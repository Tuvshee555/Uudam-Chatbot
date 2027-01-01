/**
 * «📞 Залгах»: opens the phone's own call screen with our number filled in. Instagram has no call button, only links
 * (callButtons.ts), and a link must be https, so this page stands between them. `/call/77001234` calls that number at once;
 * `/call` lists them all. Only the company's own numbers: the page can never be used to call anybody else.
 */
import type { GetServerSideProps, InferGetServerSidePropsType } from "next";
import Head from "next/head";
import { useEffect } from "react";
import { Icons } from "@/components/ui";
import { getBrand, isCompanyPhone } from "@/lib/brand";
import { companyPhonesIn, writtenPhone } from "@/lib/companyPhones";
import { contactSettingsOf } from "@/lib/contactReplies";

type Props = { phones: Array<{ digits: string; written: string }>; callNow: boolean; brand: string };

const shown = (phones: string[]) => phones.map((digits) => ({ digits, written: writtenPhone(digits) }));

export const getServerSideProps = (async ({ params, res }) => {
  const asked = (Array.isArray(params?.phone) ? params.phone : []).join("").replace(/\D/g, "");
  const brand = getBrand().nameMn;
  res.setHeader("Cache-Control", "public, max-age=300");
  if (isCompanyPhone(asked)) return { props: { phones: shown([asked]), callNow: true, brand } };
  // Numbers staff typed in the settings are ours too: reading the settings makes them known (brandSettings.ts).
  // Loaded here, not at the top: it needs the server's secrets, which a build does not have.
  const saved = await import("@/lib/travelOps").then(async (ops) => contactSettingsOf((await ops.getTravelBotSettings()).extra).phones)
    .catch((error) => { console.error("[call] the settings could not be read", error); return ""; });
  const phones = companyPhonesIn(saved || getBrand().contactPhones || "");
  if (isCompanyPhone(asked)) return { props: { phones: shown([asked]), callNow: true, brand } };
  return phones.length ? { props: { phones: shown(phones), callNow: false, brand } } : { notFound: true };
}) satisfies GetServerSideProps<Props>;

export default function CallPage({ phones, callNow, brand }: InferGetServerSidePropsType<typeof getServerSideProps>) {
  useEffect(() => { if (callNow) window.location.href = `tel:+976${phones[0].digits}`; }, [callNow, phones]);
  return (
    <>
      <Head>
        <title>{`${brand}: залгах`}</title>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="robots" content="noindex" />
      </Head>
      <main className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-surface px-5 py-10 text-center text-ink">
        <h1 className="text-xl font-bold">{brand}</h1>
        {phones.map((phone) => (
          <a key={phone.digits} href={`tel:+976${phone.digits}`} className="flex w-full max-w-sm items-center justify-center gap-3 rounded-xl bg-brand px-5 py-4 text-xl font-bold tabular-nums text-white">
            <Icons.phone size={22} /> {phone.written}
          </a>
        ))}
        <p className="text-base">Дугаар дээр дарж залгаарай.</p>
      </main>
    </>
  );
}
