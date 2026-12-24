import type { ReactNode } from "react";
import { readFilter } from "@/components/caseFilter";
import { Overview } from "@/components/Overview";

type Query = Record<string, string | string[] | undefined>;
export default async function Page({ searchParams }: { searchParams: Promise<Query> }): Promise<ReactNode> {
  return <Overview filter={readFilter(await searchParams)} />;
}
