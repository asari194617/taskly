import { gql } from "@/lib/graphql";
import { getApiBase, webFetch } from "@/lib/api";

export type Task = {
  id: number;
  title: string;
  subject_id: number;
  deadline?: string | null;
  deadline_since?: string | null;
  deadline_until?: string | null;
  description?: string | null;
  type?: string | null;
  is_require_hand_in?: boolean;
  is_self_check_required?: boolean;
  is_completion_disabled?: boolean;
  is_completed?: boolean;
  is_hidden?: boolean;
  image_url?: string | null;
  image_keys?: string[];
  image_urls?: string[];
};

export type Subject = {
  id: number;
  name_ja: string;
  name_en?: string | null;
};

export type TaskInput = {
  title: string;
  subject_id: number;
  is?: boolean;
  scr?: boolean;
  completionDisabled?: boolean;
  deadline?: string;
  deadline_since?: string;
  deadline_until?: string;
  description?: string;
  type?: string;
  image_key?: string;
  image_keys?: string[];
};

const taskFields = `id title subject_id deadline deadline_since deadline_until description image_url image_keys image_urls type is_require_hand_in is_self_check_required is_completion_disabled is_completed is_hidden`;
const taskMutationFields = `id title subject_id deadline deadline_since deadline_until description image_url image_keys image_urls type is_require_hand_in is_self_check_required is_completion_disabled`;

export const TASK_IMAGE_MAX_BYTES = 10 * 1024 * 1024;
export const TASK_IMAGE_MAX_COUNT = 5;
export const TASK_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];

export type TaskImageUpload = {
  state: "idle" | "uploading" | "processing" | "optimizing" | "error" | "done";
  progress?: number;
};

export async function uploadTaskImage(
  file: File,
  onProgress?: (upload: TaskImageUpload) => void,
): Promise<string> {
  if (!TASK_IMAGE_TYPES.includes(file.type)) {
    throw new Error("unsupported_image_type");
  }
  if (file.size <= 0 || file.size > TASK_IMAGE_MAX_BYTES) {
    throw new Error("image_too_large");
  }
  onProgress?.({ state: "processing" });
  const presignResponse = await webFetch(`${getApiBase()}/task-images/presign`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content_type: file.type, size: file.size }),
  });
  const presign = await presignResponse.json();
  if (!presignResponse.ok) {
    throw new Error(presign?.error || "image_presign_failed");
  }
  await new Promise<void>((resolve, reject) => {
    const request = new XMLHttpRequest();
    // Register listeners before open/send so cross-origin uploads report progress.
    request.upload.onprogress = (event) => {
      onProgress?.({
        state: "uploading",
        progress: event.lengthComputable && event.total > 0
          ? Math.min(100, Math.round(event.loaded / event.total * 100))
          : undefined,
      });
    };
    request.upload.onload = () => onProgress?.({ state: "processing", progress: 100 });
    request.onload = () => {
      if (request.status >= 200 && request.status < 300) {
        resolve();
      } else {
        reject(new Error("image_upload_failed"));
      }
    };
    request.onerror = request.onabort = request.ontimeout = () => reject(new Error("image_upload_failed"));
    request.open("PUT", presign.upload_url);
    for (const [name, value] of Object.entries(presign.headers as Record<string, string>)) {
      request.setRequestHeader(name, value);
    }
    onProgress?.({ state: "uploading", progress: 0 });
    request.send(file);
  });
  if (presign.optimization_required) {
    onProgress?.({ state: "optimizing" });
    await waitForOptimizedImage(presign.key);
  }
  onProgress?.({ state: "done", progress: 100 });
  return presign.key;
}

async function waitForOptimizedImage(key: string) {
  const deadline = Date.now() + 120_000;
  const url = `${getApiBase()}/task-images/status?${new URLSearchParams({ key })}`;
  let delay = 1000;
  while (Date.now() < deadline) {
    // Queue processing and transient storage failures can take multiple polls.
    const response = await webFetch(url, {
      cache: "no-store",
      signal: AbortSignal.timeout(Math.max(1, Math.min(5000, deadline - Date.now()))),
    }).catch(() => null);
    if (response?.ok) {
      const { status } = await response.json();
      if (status === "ready") return;
      if (status !== "processing") throw new Error("image_optimization_failed");
    } else if (response && response.status < 500 && response.status !== 429) {
      throw new Error("image_optimization_failed");
    }
    await new Promise((resolve) => setTimeout(resolve, Math.min(delay, Math.max(0, deadline - Date.now()))));
    delay = Math.min(delay * 2, 5000);
  }
  throw new Error("image_optimization_failed");
}

export async function loadSubjects() {
  const result = await gql<{ subjects: Subject[] }>(
    `query{ subjects{ id name_ja name_en } }`,
  );
  return result.subjects ?? [];
}

export async function loadViewerRole() {
  const result = await gql<{
    me: { is_admin: boolean; is_manager: boolean };
  }>(`query{ me{ is_admin is_manager } }`);
  return {
    isAdmin: !!result.me?.is_admin,
    isManager: !!result.me?.is_manager,
  };
}

export type TaskCursor = { cursor_deadline: string; cursor_id: string };
export type TaskPage = { items: Task[]; nextCursor: TaskCursor | null };

type TaskListOptions = {
  q?: string;
  signal?: AbortSignal;
  cursor?: TaskCursor;
  enrolledElectivesOnly?: boolean;
  subjectId?: number;
  limit?: number;
  upcomingOnly?: boolean;
};

export async function loadTasks(options: TaskListOptions = {}): Promise<TaskPage> {
  const { q, signal, cursor, enrolledElectivesOnly, subjectId, limit, upcomingOnly } = options;
  const variables = {
    q: q || undefined,
    ...cursor,
    ...(subjectId === undefined ? {} : { subject_id: subjectId }),
    ...(limit === undefined ? {} : { limit }),
  };
  const subjectVariable = subjectId === undefined ? "" : ",$subject_id:Int!";
  const subjectArg = subjectId === undefined ? "" : ", subject_id:$subject_id";
  const limitVariable = limit === undefined ? "" : ",$limit:Int!";
  const upcomingArg = upcomingOnly ? ", upcoming_only:true" : "";
  const query = (fields: string, filter?: boolean) => gql<{ tasks: { items: Task[]; next_cursor: TaskCursor | null } }>(
    `query($q:String,$cursor_deadline:String,$cursor_id:String${subjectVariable}${limitVariable}${filter ? ",$enrolled_electives_only:Boolean!" : ""}){
      tasks(limit:${limit === undefined ? "15" : "$limit"}, q:$q, cursor_deadline:$cursor_deadline, cursor_id:$cursor_id${subjectArg}${upcomingArg}${filter ? ", enrolled_electives_only:$enrolled_electives_only" : ""}){
        items{ ${fields} } next_cursor{ cursor_deadline cursor_id }
      }
    }`,
    filter ? { ...variables, enrolled_electives_only: filter } : variables,
    { signal },
  );
  try {
    const result = await query(taskFields, enrolledElectivesOnly);
    return { items: result.tasks.items ?? [], nextCursor: result.tasks.next_cursor ?? null };
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    // The Web build can reach users before the GraphQL schema is deployed.
    if (enrolledElectivesOnly && /Unknown argument "enrolled_electives_only"/i.test(message)) {
      return loadTasks({ ...options, enrolledElectivesOnly: false });
    }
    if (!/Cannot query field "(is_completion_disabled|is_completed|image_url|image_keys|image_urls)"/i.test(message)) throw error;
    const result = await query(
      "id title subject_id deadline deadline_since deadline_until description type is_require_hand_in is_self_check_required is_hidden",
      enrolledElectivesOnly,
    );
    return {
      items: (result.tasks.items ?? []).map((task) => ({ ...task, is_completed: false })),
      nextCursor: result.tasks.next_cursor ?? null,
    };
  }
}

export function searchTasks(
  q: string,
  signal?: AbortSignal,
  cursor?: TaskCursor,
  enrolledElectivesOnly?: boolean,
  subjectId?: number,
): Promise<TaskPage> {
  return loadTasks({ q, signal, cursor, enrolledElectivesOnly, subjectId });
}

export async function createTask(input: TaskInput) {
  const result = await gql<{ createTask: Task }>(
    `mutation($title:String!,$subject_id:Int!,$is:Boolean,$scr:Boolean,$completionDisabled:Boolean,$deadline:String!,$deadline_since:String,$deadline_until:String,$description:String,$type:String,$image_keys:[String!]){
      createTask(title:$title, subject_id:$subject_id, is_require_hand_in:$is, is_self_check_required:$scr, is_completion_disabled:$completionDisabled, deadline:$deadline, deadline_since:$deadline_since, deadline_until:$deadline_until, description:$description, type:$type, image_keys:$image_keys){ ${taskMutationFields} }
    }`,
    input,
  );
  return result.createTask;
}

export async function updateTask(id: number, input: Partial<TaskInput>) {
  const result = await gql<{ updateTask: Task }>(
    `mutation($id:Int!,$title:String,$subject_id:Int,$is:Boolean,$scr:Boolean,$completionDisabled:Boolean,$deadline:String,$deadline_since:String,$deadline_until:String,$description:String,$type:String,$image_keys:[String!]){
      updateTask(id:$id, title:$title, subject_id:$subject_id, is_require_hand_in:$is, is_self_check_required:$scr, is_completion_disabled:$completionDisabled, deadline:$deadline, deadline_since:$deadline_since, deadline_until:$deadline_until, description:$description, type:$type, image_keys:$image_keys){ ${taskMutationFields} }
    }`,
    { id, ...input },
  );
  return result.updateTask;
}

export function deleteTask(id: number) {
  return gql<{ deleteTask: boolean }>(
    `mutation($id:Int!){ deleteTask(id:$id) }`,
    { id },
  );
}

export function setTaskCompleted(id: number, completed: boolean) {
  return completed
    ? gql<{ completeTask: boolean }>(
        `mutation($id:Int!){ completeTask(id:$id) }`,
        { id },
      )
    : gql<{ uncompleteTask: boolean }>(
        `mutation($id:Int!){ uncompleteTask(id:$id) }`,
        { id },
      );
}

export function reportTask(taskId: number, reason: string, comment?: string) {
  return gql<{ createUserReport: { id: number } }>(
    `mutation($task_id:Int!,$reason:String!,$comment:String){ createUserReport(task_id:$task_id, reason:$reason, comment:$comment){ id } }`,
    { task_id: taskId, reason, comment },
  );
}
