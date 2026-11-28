import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "AI 사용 현황",
  description: "GPT, 피클, 뮤즈 AI 사용량과 진행 중인 업무를 한 화면에서 확인하세요.",
  icons: { icon: "/monitor.svg" },
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="ko"><body>{children}</body></html>;
}
