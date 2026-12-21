import { describe, expect, it } from "vitest";
import { contactFromEnv, landingPage } from "./sitePages";

const contact = { email: "hello@example.com", phone: "(555) 000-0000" };

describe("customer feedback on the introduction page", () => {
  it("sits right below the sign-up buttons", () => {
    const html = landingPage({ signupOpen: true, contact });
    const signUp = html.indexOf('href="/signup">Sign up free <span');
    const review = html.indexOf('id="review"');
    const nextSection = html.indexOf("Is it right for your salon?");
    expect(signUp).toBeGreaterThan(0);
    expect(review).toBeGreaterThan(signUp);
    expect(review).toBeLessThan(nextSection);
  });

  it("sends Satisfied to the Google review link when one is set", () => {
    const html = landingPage({ signupOpen: true, contact: { ...contact, reviewUrl: "https://g.page/r/abc/review" } });
    expect(html).toContain('class="rv-btn yes" href="https://g.page/r/abc/review" target="_blank" rel="noopener noreferrer"');
    expect(html).toContain("Leave us a Google review");
  });

  it("falls back to an email when no review link is set, and ignores links that are not https", () => {
    for (const reviewUrl of [undefined, "", "javascript:alert(1)"]) {
      const html = landingPage({ signupOpen: true, contact: { ...contact, reviewUrl } });
      expect(html).toContain('class="rv-btn yes" href="mailto:hello@example.com?subject=');
      expect(html).not.toContain("javascript:");
    }
  });

  it("gives five stars that each email the team with the rating filled in", () => {
    const html = landingPage({ signupOpen: true, contact });
    const stars = [...html.matchAll(/<a href="(mailto:[^"]+)" aria-label="(\d) stars?"/g)];
    expect(stars.map((m) => m[2])).toEqual(["5", "4", "3", "2", "1"]);
    const two = stars.find((m) => m[2] === "2")![1].replace(/&amp;/g, "&");
    const url = new URL(two);
    expect(url.pathname).toBe("hello@example.com");
    expect(url.searchParams.get("subject")).toBe("POS UniJV feedback: 2 of 5 stars");
    expect(url.searchParams.get("body")).toContain("What can we do better?");
  });

  it("ends with a note that it can save a bad review", () => {
    expect(landingPage({ signupOpen: true, contact }).indexOf("This feature can save you a bad review.")).toBeGreaterThan(0);
    expect(landingPage({ signupOpen: true, contact, lang: "vi" })).toContain("Tính năng này có thể giúp bạn tránh một đánh giá xấu.");
  });

  it("translates the labels to Vietnamese", () => {
    const html = landingPage({ signupOpen: true, contact, lang: "vi" });
    expect(html).toContain("Bạn thấy dịch vụ thế nào?");
    expect(html).toContain("Hài lòng");
    expect(html).toContain("Chưa hài lòng");
    expect(html).toContain(encodeURIComponent("Góp ý POS UniJV: 3/5 sao"));
  });

  it("reads the review link from POS_REVIEW_URL", () => {
    expect(contactFromEnv({ POS_REVIEW_URL: "https://g.page/r/x/review" }).reviewUrl).toBe("https://g.page/r/x/review");
    expect(contactFromEnv({}).reviewUrl).toBe("https://g.page/r/CS5usO7Cnoh-EAI/review");
  });
});
