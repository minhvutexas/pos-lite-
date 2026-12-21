import { describe, expect, it } from "vitest";
import { isPhone } from "./device";

const UA = {
  iPhone: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1",
  iPadMobileMode: "Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
  iPadDesktopMode: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15",
  androidPhone: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  androidTablet: "Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  firefoxAndroidPhone: "Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0",
  firefoxAndroidTablet: "Mozilla/5.0 (Android 14; Tablet; rv:133.0) Gecko/133.0 Firefox/133.0",
  windowsChrome: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  linuxDesktop: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
};

describe("phone or tablet/PC", () => {
  it("turns phones away by their user agent", () => {
    for (const ua of [UA.iPhone, UA.androidPhone, UA.firefoxAndroidPhone]) expect(isPhone({ userAgent: ua }), ua).toBe(true);
  });

  it("lets PCs and tablets in, including an iPad that looks like a Mac", () => {
    for (const ua of [UA.iPadMobileMode, UA.iPadDesktopMode, UA.androidTablet, UA.firefoxAndroidTablet, UA.windowsChrome, UA.linuxDesktop]) {
      expect(isPhone({ userAgent: ua }), ua).toBe(false);
    }
    expect(isPhone({ userAgent: UA.iPadDesktopMode, shortSide: 744, touchPoints: 5 })).toBe(false); // iPad mini
    expect(isPhone({ userAgent: UA.androidTablet, shortSide: 800, touchPoints: 10 })).toBe(false);
  });

  it("catches a phone asking for the desktop site by its small touch screen", () => {
    expect(isPhone({ userAgent: UA.iPadDesktopMode, shortSide: 393, touchPoints: 5 })).toBe(true);
    expect(isPhone({ userAgent: UA.linuxDesktop, shortSide: 412, touchPoints: 5 })).toBe(true);
  });

  it("doesn't block a PC with a small screen and no touch", () => {
    expect(isPhone({ userAgent: UA.windowsChrome, shortSide: 540, touchPoints: 0 })).toBe(false);
  });
});
