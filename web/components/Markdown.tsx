"use client";

import type { ComponentType, ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { IconCompare, IconIncome, IconLook, IconScissors, IconSparkle, IconSpending, IconStatement, type IconProps } from "@/components/Icons";
import { MINUS } from "@/lib/format";
import "./markdown.css";

/** Swap a hyphen-minus before a currency amount for a real minus sign. */
export function fixMinus(md: string): string {
  return md.replace(/(^|[\s(|])-(\$|CA\$|US\$|\d)/g, `$1${MINUS}$2`);
}

/** The glyph for a report section, from what its heading says. */
function sectionIcon(text: string): ComponentType<IconProps> {
  const t = text.toLowerCase();
  if (/compar|last month|vs\b|versus|change/.test(t)) return IconCompare;
  if (/cut|save|saving|trim/.test(t)) return IconScissors;
  if (/look|watch|flag|unusual|anomal|spike|duplicate/.test(t)) return IconLook;
  if (/income|earn|brought in|pay\b/.test(t)) return IconIncome;
  if (/not counted|transfer|excluded/.test(t)) return IconStatement;
  if (/money|spend|spent|went|categor/.test(t)) return IconSpending;
  return IconSparkle;
}

function textOf(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  return "";
}

/** Renders markdown from the API. Raw HTML in the source is not rendered. */
export function Markdown({ children, className = "prose" }: { children: string; className?: string }) {
  const rich = className.split(" ").includes("prose");
  return (
    <div className={className}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          img: () => null, // a remote image in an answer would be a request to someone else's server
          a: ({ href, children: c }) => (
            <a href={href} target={href?.startsWith("http") ? "_blank" : undefined} rel="noreferrer">
              {c}
            </a>
          ),
          h2: ({ children: c }) => {
            if (!rich) return <h2>{c}</h2>;
            const Glyph = sectionIcon(textOf(c));
            return (
              <h2 className="prose-section">
                <span className="prose-section-icon" aria-hidden="true">
                  <Glyph size={16} strokeWidth={2} />
                </span>
                <span>{c}</span>
              </h2>
            );
          },
        }}
      >
        {fixMinus(children)}
      </ReactMarkdown>
    </div>
  );
}
