import "server-only";
import { cookies } from "next/headers";
import { business } from "@/lib/config";
import { businessLocale, isLocale, LOCALE_COOKIE, type Locale } from "@/lib/i18n";

/** The panel's language: the one picked in the header (a cookie), else the business's own, else Portuguese. */
export async function getLocale(): Promise<Locale> {
  const picked = (await cookies()).get(LOCALE_COOKIE)?.value;
  if (isLocale(picked)) return picked;
  try {
    return businessLocale(business());
  } catch {
    return "pt";
  }
}
