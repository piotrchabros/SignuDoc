import type { SignerLanguage } from "./languages.ts";

type Fn = (...args: never[]) => string;
export type MessageShape = Record<string, string | Fn>;
export type Messages<T extends MessageShape> = {
  [K in keyof T]: T[K] extends (...a: infer A) => string
    ? (...a: A) => string
    : string;
};

/** Polish is typed against English, so a missing key or a wrong argument list fails tsc. */
export function defineMessages<const T extends MessageShape>(
  en: T,
  pl: Messages<T>,
): Record<SignerLanguage, Messages<T>> {
  return { en: en as unknown as Messages<T>, pl };
}
