import { useNavigate, useSearchParams } from "react-router";
import * as React from "react";
import { useWindowVirtualizer } from "@tanstack/react-virtual";
import {
  taskRows,
  visibleTasks,
  type CompletionFilter,
} from "@/features/tasks/list-model";
import { useTaskSearch } from "@/features/tasks/useTaskSearch";
import { useAcademicLinks } from "@/features/academic-links";
import { useTaskCompletion } from "@/features/tasks/useTaskCompletion";
import { useTaskActions } from "@/features/tasks/useTaskActions";
import { TaskFormFields } from "@/features/tasks/TaskFormFields";
import { TaskCard } from "@/features/tasks/TaskCard";
import {
  TaskReportDialog,
  TasksListDeleteDialog,
} from "@/features/tasks/TaskDialogs";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useMediaQuery } from "@/react/hooks/useMediaQuery";
import { toast } from "@/hooks/use-toast";
import { AlertCircle, FileText, Plus, Search, X } from "lucide-react";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import { useLang } from "@/react/LanguageProvider";
import {
  loadSubjects,
  loadViewerRole,
  type Subject,
} from "@/features/tasks/api";

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

export default function TasksList() {
  const navigate = useNavigate();
  const { dict, lang } = useLang();
  const [searchParams, setSearchParams] = useSearchParams();
  const subjectParam = searchParams.get("subject_id") ?? "";
  const subjectId = /^[1-9]\d*$/.test(subjectParam) && Number(subjectParam) <= 2147483647
    ? Number(subjectParam) : undefined;
  const academicLinks = useAcademicLinks();
  const [enrolledElectivesOnly, setEnrolledElectivesOnly] = React.useState(true);

  const formatHeadingForDate = React.useCallback(
    (d: Date): string => {
      const today = startOfDay(new Date());
      const diffMs = startOfDay(d).getTime() - today.getTime();
      const diffDays = Math.round(diffMs / (1000 * 60 * 60 * 24));
      if (diffDays === 0) return dict.tasks.today;
      if (diffDays === 1) return dict.tasks.tomorrow;
      if (diffDays === 2) return dict.tasks.dayAfterTomorrow;
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, "0");
      const day = String(d.getDate()).padStart(2, "0");
      return `${y}/${m}/${day}`;
    },
    [dict.tasks],
  );

  const {
    items,
    setItems,
    pauseRevalidation,
    nextCursor,
    loadingMore,
    loadMoreError,
    error,
    setError,
    q,
    qInput,
    setQInput,
    submitSearch,
    loadMore,
  } = useTaskSearch(dict.tasks.loadFailed, subjectId === undefined && enrolledElectivesOnly, subjectId);
  const [isAdmin, setIsAdmin] = React.useState(false);
  const [isManager, setIsManager] = React.useState(false);
  const [completedFilter, setCompletedFilter] =
    React.useState<CompletionFilter>("all");
  const { pending, toggleWithPending } = useTaskCompletion(
    setItems,
    (error: any) => {
      toast({
        variant: "destructive",
        title: dict.toast.updateFailed,
        description: error?.message,
      });
    },
    pauseRevalidation,
  );
  const {
    creating,
    createOpen,
    setCreateOpen,
    editingId,
    createValues,
    createSetters,
    editValues,
    editSetters,
    createTask,
    beginEdit,
    cancelEdit,
    saveEdit,
    deleteTask,
    deleteOpen,
    setDeleteOpen,
    deleteTargetId,
    setDeleteTargetId,
    reportOpen,
    setReportOpen,
    reportTargetId,
    setReportTargetId,
    reportReason,
    setReportReason,
    reportComment,
    setReportComment,
    reportSubmittingId,
    submitReport,
  } = useTaskActions(items, setItems);
  const editTitleRef = React.useRef<HTMLInputElement>(null);
  // Focus once per edit, not whenever a virtualized card scrolls back into view.
  React.useLayoutEffect(() => {
    if (editingId != null) editTitleRef.current?.focus();
  }, [editingId]);
  const [subjects, setSubjects] = React.useState<Subject[]>([]);
  const selectedSubject = subjects.find((subject) => subject.id === subjectId);
  const subjectTitle = (lang === "en" ? selectedSubject?.name_en : null)
    || selectedSubject?.name_ja || `${dict.tasks.subjectId} ${subjectId}`;
  const isDesktop = useMediaQuery("(min-width: 768px)");
  const createButton = React.useRef<HTMLButtonElement>(null);
  const createOrigin = React.useRef<HTMLElement | null>(null);
  const openCreate = React.useCallback((origin: HTMLElement | null) => {
    if (window.matchMedia("(min-width: 768px)").matches) {
      createOrigin.current = origin === document.body ? null : origin;
      setCreateOpen(true);
    } else void navigate("/tasks/new");
  }, [navigate, setCreateOpen]);
  // One-time bootstrap: subjects and my role; avoid reloading on each search
  React.useEffect(() => {
    loadSubjects()
      .then(setSubjects)
      .catch((e) => setError(e?.message || dict.tasks.loadFailed));
    loadViewerRole()
      .then((role) => {
        setIsAdmin(role.isAdmin);
        setIsManager(role.isManager);
      })
      .catch(() => {
        /* ignore role load error for now */
      });
  }, [dict.tasks.loadFailed]);

  const shownItems = React.useMemo(
    () => visibleTasks(error ? [] : items ?? [], q, completedFilter, undefined, subjectId),
    [error, items, q, completedFilter, subjectId],
  );
  const rows = React.useMemo(
    () => taskRows(shownItems, formatHeadingForDate, dict.tasks.noDeadline),
    [shownItems, formatHeadingForDate, dict.tasks.noDeadline],
  );

  const listRef = React.useRef<HTMLDivElement>(null);
  const [scrollMargin, setScrollMargin] = React.useState(0);
  React.useLayoutEffect(() => {
    const update = () => {
      if (listRef.current) {
        const top =
          listRef.current.getBoundingClientRect().top + window.scrollY;
        setScrollMargin((current) => (current === top ? current : top));
      }
    };
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  });
  const virtualizer = useWindowVirtualizer({
    count: rows.length + (nextCursor ? 1 : 0),
    estimateSize: (index) =>
      index === rows.length ? 64 : rows[index]?.heading ? 158 : 122,
    getItemKey: (index) => rows[index]?.task.id ?? "load-more",
    overscan: 5,
    scrollMargin,
    useFlushSync: false,
  });
  const virtualItems = virtualizer.getVirtualItems();
  React.useEffect(() => {
    if (
      nextCursor &&
      !loadingMore &&
      !loadMoreError &&
      virtualItems.some((item) => item.index === rows.length)
    )
      void loadMore();
  }, [
    nextCursor,
    loadingMore,
    loadMoreError,
    virtualItems,
    rows.length,
    loadMore,
  ]);

  // Require a modifier so ordinary typing and dictation cannot trigger actions.
  React.useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (
        !e.ctrlKey || e.altKey || e.metaKey || e.shiftKey ||
        e.defaultPrevented || e.isComposing || e.repeat
      )
        return;
      const target = e.target instanceof HTMLElement ? e.target : null;
      if (
        target?.isContentEditable ||
        target?.closest('input, textarea, select, [role="dialog"], [role="menu"]')
      )
        return;
      if (e.key === "Enter" && !target?.closest("a[href]")) {
        e.preventDefault();
        openCreate(target);
      } else if (e.key === "/") {
        e.preventDefault();
        toast({
          title: dict.tasks.shortcutsTitle,
          description: dict.tasks.shortcutsDesc,
        });
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dict.tasks, openCreate]);

  // Ctrl+S / Cmd+S to save when editing
  React.useEffect(() => {
    function onSaveKey(e: KeyboardEvent) {
      const isSave =
        (e.key === "s" || e.key === "S") && (e.metaKey || e.ctrlKey);
      if (!isSave) return;
      if (editingId != null) {
        e.preventDefault();
        saveEdit(editingId);
      }
    }
    window.addEventListener("keydown", onSaveKey);
    return () => window.removeEventListener("keydown", onSaveKey);
  }, [
    editingId,
    saveEdit,
  ]);

  let listStatus = null;
  if (error) {
    listStatus = (
      <Empty className="border" role="alert">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <AlertCircle className="h-5 w-5" />
          </EmptyMedia>
          <EmptyTitle>{dict.tasks.loadFailed}</EmptyTitle>
          <EmptyDescription>{error}</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button onClick={() => window.location.reload()}>
            {dict.common.reload}
          </Button>
        </EmptyContent>
      </Empty>
    );
  } else if (!items) {
    listStatus = (
      <div className="space-y-3">
        {[1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="border rounded-lg p-4 space-y-3">
            <div className="flex items-start justify-between">
              <div className="space-y-2 flex-1">
                <Skeleton className="h-5 w-3/4" />
                <Skeleton className="h-4 w-1/2" />
              </div>
              <Skeleton className="h-6 w-16" />
            </div>
            <Skeleton className="h-4 w-full" />
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Toolbar */}
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0 flex-1 sm:max-w-xl">
          <InputGroup className="min-h-11 rounded-md border-input bg-background">
            <InputGroupInput
              aria-label={dict.tasks.searchLabel}
              className="min-h-11"
              placeholder={dict.tasks.searchLabel}
              value={qInput}
              onChange={(e) => setQInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  submitSearch();
                }
              }}
            />
            <InputGroupAddon>
              <Search className="h-4 w-4" />
            </InputGroupAddon>
            <InputGroupAddon
              align="inline-end"
              role="status"
              aria-atomic="true"
              className="sr-only tabular-nums sm:not-sr-only sm:flex"
            >
              {!listStatus && (
                <>
                  <span className="sr-only">{dict.tasks.shownTasks} </span>
                  {dict.tasks.itemsCount(shownItems.length)}
                </>
              )}
            </InputGroupAddon>
          </InputGroup>
        </div>
        <Button
          ref={createButton}
          className="min-h-11 shrink-0"
          aria-keyshortcuts="Control+Enter"
          onClick={(event) => openCreate(event.currentTarget)}
        >
          <Plus aria-hidden="true" /> {dict.tasks.newTask}
        </Button>
      </div>

      <div
        role="group"
        aria-label={dict.tasks.listFilters}
        className="-mt-2"
      >
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { key: "incomplete", label: dict.tasks.incomplete },
              { key: "completed", label: dict.tasks.completed },
            ] as const
          ).map((f) => {
            const active = completedFilter === f.key;
            return (
              <Button
                key={f.key}
                type="button"
                size="sm"
                className="min-h-9"
                variant={active ? "default" : "secondary"}
                aria-pressed={active}
                onClick={() =>
                  setCompletedFilter((prev) => (prev === f.key ? "all" : f.key))
                }
              >
                {f.label}
              </Button>
            );
          })}
          {subjectId === undefined ? (
            <Button
              type="button"
              size="sm"
              className="min-h-9"
              variant={enrolledElectivesOnly ? "default" : "secondary"}
              aria-pressed={enrolledElectivesOnly}
              onClick={() => setEnrolledElectivesOnly((current) => !current)}
            >
              {dict.tasks.enrolledElectivesOnly}
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              className="min-h-9"
              variant="secondary"
              aria-label={`${subjectTitle} · ${dict.tasks.clearSubjectFilter}`}
              onClick={() => setSearchParams((current) => {
                const next = new URLSearchParams(current);
                next.delete("subject_id");
                return next;
              })}
            >
              {subjectTitle} <X aria-hidden="true" />
            </Button>
          )}
        </div>
      </div>

      {/* Desktop form; mobile registration has its own route. */}
      <Dialog
        open={isDesktop && createOpen}
        onOpenChange={(v: boolean) => setCreateOpen(isDesktop ? v : createOpen)}
      >
        <DialogContent
          className="sm:max-w-[640px] max-h-[90dvh] overflow-y-auto"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const origin = createOrigin.current;
            (origin?.isConnected ? origin : createButton.current)?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>{dict.tasks.createTaskTitle}</DialogTitle>
            <DialogDescription>
              {dict.tasks.enterRequiredInfo}
            </DialogDescription>
          </DialogHeader>
          <TaskFormFields
            id="nt-dialog"
            deadlinePresentation="popover"
            values={createValues}
            set={createSetters}
            subjects={subjects}
          />
          <div className="mt-3">
            <Button onClick={createTask} disabled={creating}>
              {dict.tasks.create}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      {/* Keep the search input mounted while results load or show an error. */}
      {listStatus}
      {!listStatus && shownItems.length === 0 &&
        !nextCursor &&
        (q ? (
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <FileText className="h-5 w-5" />
              </EmptyMedia>
              <EmptyTitle>{dict.tasks.noSearchResults}</EmptyTitle>
              <EmptyDescription>
                {dict.tasks.noSearchResultsDesc}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : completedFilter !== "all" ? (
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <FileText className="h-5 w-5" />
              </EmptyMedia>
              <EmptyTitle>{dict.tasks.noTasks}</EmptyTitle>
            </EmptyHeader>
          </Empty>
        ) : (
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <FileText className="h-5 w-5" />
              </EmptyMedia>
              <EmptyTitle>{dict.tasks.noTasks}</EmptyTitle>
              <EmptyDescription>{dict.tasks.noTasksDesc}</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <div className="hidden md:block w-full max-w-xl text-left space-y-3">
                <TaskFormFields
                  id="nt-inline"
                  values={createValues}
                  set={createSetters}
                  subjects={subjects}
                />
                <Button onClick={createTask} disabled={creating}>
                  {dict.tasks.create}
                </Button>
              </div>
            </EmptyContent>
          </Empty>
        ))}

      {/* Only visible task rows stay mounted while the window scrolls. */}
      <div
        ref={listRef}
        className="relative"
        style={{ height: virtualizer.getTotalSize() }}
      >
        {virtualItems.map((virtualRow) => {
          const row = rows[virtualRow.index];
          const t = row?.task;
          if (!t) {
            return (
              <div
                key="load-more"
                data-index={virtualRow.index}
                ref={virtualizer.measureElement}
                className="absolute left-0 top-0 w-full py-3 text-center"
                style={{
                  transform: `translateY(${virtualRow.start - scrollMargin}px)`,
                }}
              >
                {loadMoreError ? (
                  <Button variant="outline" onClick={() => void loadMore()}>
                    {dict.common.reload}
                  </Button>
                ) : (
                  <Skeleton className="mx-auto h-8 w-40" />
                )}
              </div>
            );
          }
          const isEditing = editingId === t.id;
          const pendingInfo = pending[t.id];
          return (
            <div
              key={t.id}
              data-index={virtualRow.index}
              ref={virtualizer.measureElement}
              className="absolute left-0 top-0 w-full pb-3"
              style={{
                transform: `translateY(${virtualRow.start - scrollMargin}px)`,
              }}
            >
              {row.heading && (
                <h3 className="text-sm font-medium text-muted-foreground mb-2">
                  {row.heading}
                </h3>
              )}
              <ul>
                <TaskCard
                  t={t}
                  pendingInfo={!!pendingInfo}
                  isEditing={isEditing}
                  editTitleRef={editTitleRef}
                  canManage={isAdmin || isManager}
                  subjects={subjects}
                  hasTimetable={academicLinks?.subjects.includes(t.subject_id)}
                  editValues={editValues}
                  editSetters={editSetters}
                  toggleWithPending={toggleWithPending}
                  saveEdit={saveEdit}
                  cancelEdit={cancelEdit}
                  beginEdit={beginEdit}
                  onDelete={(id) => {
                    setDeleteTargetId(id);
                    setDeleteOpen(true);
                  }}
                  onReport={(id) => {
                    setReportTargetId(id);
                    setReportOpen(true);
                  }}
                />
              </ul>
            </div>
          );
        })}
      </div>
      {/* Delete confirm dialog */}
      <TasksListDeleteDialog
        open={deleteOpen}
        setOpen={setDeleteOpen}
        onConfirm={() => {
          if (deleteTargetId != null) {
            deleteTask(deleteTargetId);
            setDeleteTargetId(null);
          }
        }}
      />
      <TaskReportDialog
        open={reportOpen}
        setOpen={setReportOpen}
        targetId={reportTargetId}
        reason={reportReason}
        setReason={setReportReason}
        comment={reportComment}
        setComment={setReportComment}
        submittingId={reportSubmittingId}
        onSubmit={submitReport}
      />
    </div>
  );
}
