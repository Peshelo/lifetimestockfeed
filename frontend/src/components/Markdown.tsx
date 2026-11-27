"use client";

import ReactMarkdown from "react-markdown";

export function Markdown({ children }: { children: string }) {
  return (
    <div className="brms-md">
      <ReactMarkdown>{children}</ReactMarkdown>
    </div>
  );
}
