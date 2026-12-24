import type { ReactNode } from "react";
import { CaseReview } from "@/components/CaseReview";

export default async function Page({ params }: { params: Promise<{ caseId: string }> }): Promise<ReactNode> {
  return <CaseReview id={(await params).caseId} />;
}
