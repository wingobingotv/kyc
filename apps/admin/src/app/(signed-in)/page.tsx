import type { ReactNode } from "react";
import { readFilter } from "@/components/caseFilter";
import { Queue } from "@/components/Queue";

type Query = Record<string, string | string[] | undefined>;
export default async function Page({ searchParams }: { searchParams: Promise<Query> }): Promise<ReactNode> {
  const query = await searchParams;
  const { status, ...filter } = readFilter(query);
  return <Queue filter={{ ...filter, status: status === "ALL" ? undefined : (status ?? "UNDER_REVIEW") }} cursor={typeof query.cursor === "string" ? query.cursor : ""} />;
}
