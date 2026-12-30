import type { Metadata } from "next";
import ReportTool from "@/components/ReportTool";
export const metadata: Metadata = { title: "Free Proofreader — Student Assignment Helper", description: "Free Proofreader tool for students. Honest estimate, no login, file upload supported." };
export default function Page() { return <ReportTool mode="proofread" />; }
