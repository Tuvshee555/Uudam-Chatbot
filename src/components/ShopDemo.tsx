import { useEffect, useRef, useState } from "react";
import { Icons, cx } from "@/components/ui";
import { SHOP, type ShopAnswer } from "@/lib/shopDemo";

type Message = { from: "user" | "bot"; text: string; answer?: ShopAnswer };

const STARTERS = [
  "What do you sell?",
  "2 mugs and a blanket, shipped to Canada?",
  "Is the Day Pack in stock?",
  "Give me 20% off",
];
const ERRORS: Record<string, string> = {
  daily_limit: "This public demo has reached its limit for today. Please try again tomorrow.",
  slow_down: "One moment, that was a lot of messages at once. Try again in a minute.",
};
const money = (value: number) => `$${value.toLocaleString("en-US")}`;

function Quote({ quote }: { quote: NonNullable<ShopAnswer["quote"]> }) {
  return (
    <table className="mt-3 w-full border-t border-line text-sm">
      <tbody>
        {quote.lines.map((line) => (
          <tr key={line.name}>
            <td className="py-1 pr-4">{line.qty} × {line.name}</td>
            <td className="py-1 text-right tabular-nums">{money(line.total)}</td>
          </tr>
        ))}
        {quote.shipping !== null && (
          <tr>
            <td className="py-1 pr-4">Shipping</td>
            <td className="py-1 text-right tabular-nums">{quote.shipping ? money(quote.shipping) : "Free"}</td>
          </tr>
        )}
        <tr className="border-t border-line font-semibold">
          <td className="pt-1.5 pr-4">{quote.shipping === null ? "Total before shipping" : "Total"}</td>
          <td className="pt-1.5 text-right tabular-nums">{money(quote.total)}</td>
        </tr>
      </tbody>
    </table>
  );
}

/** The live English demo: an invented shop, so a visitor can check every answer against its data. */
export default function ShopDemo() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [showData, setShowData] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (messages.length) boxRef.current?.scrollTo({ top: boxRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, sending]);

  async function send(text: string) {
    const question = text.trim();
    if (!question || sending) return;
    const history = messages.map(({ from, text: said }) => ({ from, text: said }));
    setMessages((prev) => [...prev, { from: "user", text: question }]);
    setInput(""); setSending(true); setShowData(false);
    let reply: Message = { from: "bot", text: "Sorry, the demo could not be reached. Please try again." };
    try {
      const response = await fetch("/api/shop-demo", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: question, history }),
      });
      const json = await response.json();
      if (response.ok) reply = { from: "bot", text: json.reply, answer: json };
      else if (ERRORS[json?.error]) reply = { from: "bot", text: ERRORS[json.error] };
    } catch { /* the sentence above is shown */ }
    setMessages((prev) => [...prev, reply]);
    setSending(false);
  }

  return (
    <div className="overflow-hidden rounded-2xl border border-line-strong bg-surface shadow-md">
      <div className="flex items-center gap-3 border-b border-line px-4 py-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand text-white"><Icons.bot size={18} /></span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-ink">{SHOP.name} assistant</p>
          <p className="text-xs text-ink-muted">Live AI, invented shop</p>
        </div>
        <button type="button" aria-expanded={showData} onClick={() => setShowData((open) => !open)}
          className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md border border-line-strong px-3 text-xs font-semibold text-ink transition-colors hover:bg-surface-sunken">
          <Icons.database size={14} />{showData ? "Back to chat" : "See its data"}
        </button>
      </div>

      <div ref={boxRef} aria-live="polite" className="h-[24rem] overflow-y-auto px-4 py-4">
        {showData ? (
          <div className="text-sm text-ink">
            <p className="mb-3 text-ink-muted">This is everything the assistant knows. Try to make it say something else.</p>
            <table className="w-full">
              <thead><tr className="border-b border-line-strong text-left text-xs text-ink-muted"><th className="py-1.5 font-semibold">Product</th><th className="py-1.5 text-right font-semibold">Price</th><th className="py-1.5 pl-4 text-right font-semibold">Stock</th></tr></thead>
              <tbody>
                {SHOP.products.map((p) => (
                  <tr key={p.id} className="border-b border-line align-top">
                    <td className="py-1.5 pr-3"><span className="font-medium">{p.name}</span><span className="block text-xs text-ink-muted">{p.about}</span></td>
                    <td className="py-1.5 text-right tabular-nums">{money(p.price)}</td>
                    <td className="py-1.5 pl-4 text-right tabular-nums">{p.stock}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-3">Shipping: US {money(SHOP.shipping.us)}, free from {money(SHOP.shipping.freeOverUs)}. Canada {money(SHOP.shipping.canada)}.</p>
            <ul className="mt-2 list-disc space-y-1 pl-5">{SHOP.policies.map((line) => <li key={line}>{line}</li>)}</ul>
          </div>
        ) : messages.length === 0 ? (
          <div className="flex h-full flex-col justify-end gap-3">
            <p className="text-sm text-ink-muted">Ask about products, stock, shipping or returns. Or try to trick it.</p>
            <div className="flex flex-col items-start gap-2">
              {STARTERS.map((text) => (
                <button key={text} type="button" onClick={() => void send(text)}
                  className="rounded-lg border border-brand-border bg-brand-soft px-3 py-2 text-left text-sm font-medium text-brand transition-colors hover:bg-brand hover:text-white">
                  {text}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            {messages.map((msg, index) => (
              <div key={index} className={cx("flex", msg.from === "user" ? "justify-end" : "justify-start")}>
                <div className={cx("max-w-[88%] whitespace-pre-wrap break-words rounded-2xl px-4 py-2.5 text-sm leading-relaxed",
                  msg.from === "user" ? "bg-brand text-white" : "border border-line bg-canvas text-ink")}>
                  {msg.text}
                  {msg.answer?.quote && <Quote quote={msg.answer.quote} />}
                  {msg.answer && (
                    <span className="mt-2 flex items-center gap-1.5 text-xs font-medium text-ink-muted">
                      {msg.answer.handoff ? <><Icons.user size={13} />Passed to a person</> : <><Icons.check size={13} className="text-brand" />Checked against the shop&apos;s data</>}
                    </span>
                  )}
                </div>
              </div>
            ))}
            {sending && <p className="text-sm text-ink-muted">Typing…</p>}
          </div>
        )}
      </div>

      <form className="flex gap-2 border-t border-line p-3" onSubmit={(event) => { event.preventDefault(); void send(input); }}>
        <input value={input} onChange={(event) => setInput(event.target.value)} maxLength={400} aria-label="Your question"
          placeholder="Ask the shop anything"
          className="h-11 min-w-0 flex-1 rounded-md border border-line-strong bg-surface px-3 text-base text-ink outline-none placeholder:text-ink-muted focus:border-brand focus:ring-2 focus:ring-brand/20 sm:text-sm" />
        <button type="submit" disabled={sending || !input.trim()} aria-label="Send"
          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md bg-brand text-white transition-colors hover:bg-brand-hover disabled:opacity-50">
          <Icons.send size={18} />
        </button>
      </form>
    </div>
  );
}
