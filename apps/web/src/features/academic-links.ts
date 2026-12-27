import { useEffect, useState } from "react";
import { getApiBase, webFetch } from "@/lib/api";

type AcademicLinks = {
  subjects: number[];
  destinations?: {
    academicYear: number;
    courseCode?: string;
    termId: string;
    cohortId?: string;
    courseId: string;
  }[];
};

export function useAcademicLinks() {
  const [links, setLinks] = useState<AcademicLinks | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void webFetch(`${getApiBase()}/academic/links`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) return;
        const result = await response.json() as AcademicLinks;
        if (!controller.signal.aborted && Array.isArray(result?.subjects)) {
          setLinks(result);
        }
      })
      .catch(() => {
        // Backlinks are optional for assignment and enrollment pages.
      });
    return () => controller.abort();
  }, []);

  return links;
}
