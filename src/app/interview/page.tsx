import type { Metadata } from "next";
import InterviewRoom from "@/components/InterviewRoom";

export const metadata: Metadata = {
  title: "Talk with The Berkshire Eagle · EaglePulse",
  description: "A one-minute voice interview for The Berkshire Eagle newsroom. En español: ?lang=es",
};

/** Bare /interview: the newsroom's most recent interview plan. `?lang=es` starts in Spanish. */
export default async function LatestInterviewPage({
  searchParams,
}: {
  searchParams: Promise<{ lang?: string }>;
}) {
  const { lang } = await searchParams;
  return <InterviewRoom slug="latest" initialLang={lang === "es" ? "es" : "en"} />;
}
