import type { Metadata } from "next";
import InterviewRoom from "@/components/InterviewRoom";

export const metadata: Metadata = {
  title: "Talk with The Berkshire Eagle · EaglePulse",
  description: "A one-minute voice interview for The Berkshire Eagle newsroom. En español: ?lang=es",
};

export default async function InterviewPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ lang?: string }>;
}) {
  const [{ slug }, { lang }] = await Promise.all([params, searchParams]);
  return <InterviewRoom slug={slug} initialLang={lang === "es" ? "es" : "en"} />;
}
