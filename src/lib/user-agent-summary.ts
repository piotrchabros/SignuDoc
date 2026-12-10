/** Short, human-readable device summary such as "Chrome 131 · Windows" or "Safari · iOS". */
export function summarizeUserAgent(ua: string | null): string | null {
  const text = ua?.trim();
  if (!text) return null;

  const browser = detectBrowser(text);
  const os = detectOs(text);
  if (browser && os) return `${browser} · ${os}`;
  return browser ?? os;
}

function major(text: string, pattern: RegExp): string {
  return pattern.exec(text)?.[1] ?? "";
}

function withVersion(name: string, version: string): string {
  return version ? `${name} ${version}` : name;
}

function detectBrowser(ua: string): string | null {
  if (/\b(?:Edg|EdgA|EdgiOS)\//.test(ua)) {
    return withVersion("Edge", major(ua, /\bEdg(?:A|iOS)?\/(\d+)/));
  }
  if (/\bOPR\/|\bOpera\b/.test(ua))
    return withVersion("Opera", major(ua, /\bOPR\/(\d+)/));
  if (/\bFirefox\/|\bFxiOS\//.test(ua)) {
    return withVersion("Firefox", major(ua, /\b(?:Firefox|FxiOS)\/(\d+)/));
  }
  if (/\bSamsungBrowser\//.test(ua)) {
    return withVersion(
      "Samsung Internet",
      major(ua, /\bSamsungBrowser\/(\d+)/),
    );
  }
  if (/\b(?:Chrome|CriOS)\//.test(ua)) {
    return withVersion("Chrome", major(ua, /\b(?:Chrome|CriOS)\/(\d+)/));
  }
  if (/\bSafari\//.test(ua)) return "Safari";
  return null;
}

function detectOs(ua: string): string | null {
  if (/\b(?:iPhone|iPad|iPod)\b/.test(ua)) return "iOS";
  if (/\bAndroid\b/.test(ua)) return "Android";
  if (/\bWindows\b/.test(ua)) return "Windows";
  if (/\bCrOS\b/.test(ua)) return "ChromeOS";
  if (/\bMac OS X\b|\bMacintosh\b/.test(ua)) return "macOS";
  if (/\bLinux\b|\bX11\b/.test(ua)) return "Linux";
  return null;
}
