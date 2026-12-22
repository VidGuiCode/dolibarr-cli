import { describe, expect, it } from "vitest";
// @ts-expect-error -- plain .mjs guard script, shared with `npm run scrub`
import { findPersonalValues } from "../scripts/scrub.mjs";

/** Built at run time, or the scrub check would report this file. */
const at = "@";
const dots = (...parts: (string | number)[]) => parts.join(".");
const kinds = (text: string) =>
  (findPersonalValues(text) as { kind: string }[]).map((f) => f.kind);

describe("scrub check", () => {
  it("reports a real-looking instance URL, email and IP address", () => {
    expect(kinds(`fetch("https://${dots("erp", "some-company", "eu")}/api")`)).toEqual(["URL"]);
    expect(kinds(`contact: jane${at}${dots("some-company", "eu")}`)).toEqual(["email"]);
    expect(kinds(`http://${dots(192, 168, 1, 20)}:8080`)).toEqual(["IP address"]);
  });

  it("is not fooled by a domain that merely contains a placeholder", () => {
    expect(kinds(`https://${dots("example", "com", "evil", "eu")}`)).toEqual(["URL"]);
    expect(kinds(`https://${dots("notexample", "com")}`)).toEqual(["URL"]);
  });

  it("reports the line number", () => {
    const text = `ok\nhttps://${dots("erp", "some-company", "eu")}\n`;
    expect(findPersonalValues(text)).toMatchObject([{ line: 2 }]);
  });

  it("accepts placeholders, loopback, public links and version numbers", () => {
    const ok = [
      "https://erp.example.com/api/index.php",
      "https://your-dolibarr.example.com",
      "bob@example.com",
      "http://127.0.0.1:8080 http://localhost:3000",
      "https://github.com/VidGuiCode/dolibarr-cli",
      "Dolibarr 20.0.2 on Node 22.24.0",
    ];
    expect(findPersonalValues(ok.join("\n"))).toEqual([]);
  });
});
