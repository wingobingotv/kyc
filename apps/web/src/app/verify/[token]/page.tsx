import type { ReactNode } from "react";
import { Invitation } from "@/components/Invitation";

export default async function Page({ params }: { params: Promise<{ token: string }> }): Promise<ReactNode> {
  return <Invitation token={(await params).token} />;
}
