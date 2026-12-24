import type { ReactNode } from "react";
import { Signals } from "@/components/Signals";

type Query = Record<string, string | string[] | undefined>;
export default async function Page({ searchParams }: { searchParams: Promise<Query> }): Promise<ReactNode> {
  const { all, cursor } = await searchParams;
  return <Signals open={all !== "true"} cursor={typeof cursor === "string" ? cursor : ""} />;
}
