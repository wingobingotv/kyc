import type { ReactNode } from "react";
import { Queue } from "@/components/Queue";

type Query = Record<string, string | string[] | undefined>;
export default async function Page({ searchParams }: { searchParams: Promise<Query> }): Promise<ReactNode> {
  const { status, help, cursor } = await searchParams;
  return <Queue status={typeof status === "string" ? status : "UNDER_REVIEW"} help={help === "true"} cursor={typeof cursor === "string" ? cursor : ""} />;
}
