import { test, expect } from "bun:test";
import { zipSync, strToU8 } from "fflate";
import { parsePasswords, matchPassword, makeSession, verifySession, readCookie } from "../src/auth";
import { docxToText, documentXmlToText } from "../src/docx";
import { SseParser, extractJson } from "../src/sse";

test("parsePasswords handles labels and bare passwords", () => {
  expect(parsePasswords("kaf1:abc, xyz ,:bad,")).toEqual([
    { label: "kaf1", password: "abc" },
    { label: "user", password: "xyz" },
    { label: "user", password: ":bad" },
  ]);
  expect(parsePasswords(undefined)).toEqual([]);
});

test("matchPassword returns label or null", async () => {
  const e = parsePasswords("a:one,b:two");
  expect(await matchPassword(e, "two")).toBe("b");
  expect(await matchPassword(e, "three")).toBeNull();
  expect(await matchPassword([], "x")).toBeNull();
});

test("session sign/verify/expiry/tamper", async () => {
  const t = await makeSession("s3cret", "кафедра 1", 1000);
  expect(await verifySession("s3cret", t, 1001)).toBe("кафедра 1");
  expect(await verifySession("other", t, 1001)).toBeNull();
  expect(await verifySession("s3cret", t, 1000 + 8 * 86400)).toBeNull();
  expect(await verifySession("s3cret", t.replace(/^[^.]+/, "admin"), 1001)).toBeNull();
  expect(await verifySession("s3cret", null, 1)).toBeNull();
});

test("readCookie", () => {
  expect(readCookie("a=1; ipra_session=x.y.z; b=2", "ipra_session")).toBe("x.y.z");
  expect(readCookie(null, "a")).toBeNull();
});

test("docx text with table and entities", () => {
  const xml = `<w:document><w:body>
    <w:p><w:r><w:t>Тема &amp; план</w:t></w:r></w:p>
    <w:tbl><w:tr><w:tc><w:p><w:r><w:t>Этап</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t xml:space="preserve">Срок </w:t></w:r></w:p></w:tc></w:tr>
    <w:tr><w:tc><w:p><w:r><w:t>Обзор</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>май 2027</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
    <w:p><w:r><w:t>Конец</w:t></w:r><w:r><w:tab/><w:t>!</w:t></w:r></w:p></w:body></w:document>`;
  expect(documentXmlToText(xml)).toBe("Тема & план\nЭтап | Срок\nОбзор | май 2027\nКонец\t!");
  const docx = zipSync({ "word/document.xml": strToU8(xml), "[Content_Types].xml": strToU8("<x/>") });
  expect(docxToText(docx)).toContain("Обзор | май 2027");
  expect(() => docxToText(zipSync({ "a.txt": strToU8("x") }))).toThrow();
});

test("SSE parser across chunk boundaries", () => {
  const p = new SseParser();
  const a = p.push(': OPENROUTER PROCESSING\n\ndata: {"choices":[{"delta":{"content":"{\\"a\\""}}]}\n\ndata: {"choi');
  const b = p.push('ces":[{"delta":{"content":":1}"}}]}\n\ndata: [DONE]\n\n');
  expect([...a, ...b]).toEqual([{ content: '{"a"' }, { content: ":1}" }, { done: true }]);
  expect(new SseParser().push('data: {"error":{"message":"boom"}}\n')).toEqual([{ error: "boom" }]);
});

test("extractJson tolerates fences", () => {
  expect(extractJson('```json\n{"x": 1}\n```')).toEqual({ x: 1 });
  expect(() => extractJson("no json")).toThrow();
});

import { coerce } from "../src/coerce";
import SCHEMA from "../docs/report.schema.json";

test("coerce forces the report schema", () => {
  const evil = { is_ipra: "true", meta: { student: { onclick: "alert(1)" }, extra: 1 }, verdict: { code: "hack" },
    scores: { formal: 500 }, sections: [{ findings: [{ severity: "boom", title: 5 }] }], typos: "x" };
  const r = coerce(SCHEMA as object, evil) as any;
  expect(r.is_ipra).toBe(true);
  expect(r.meta.student).toBe("");
  expect("extra" in r.meta).toBe(false);
  expect(r.verdict.code).toBe("revise");
  expect(r.sections[0].findings[0].severity).toBe("info");
  expect(r.sections[0].findings[0].title).toBe("5");
  expect(r.typos).toEqual([]);
  const sample = require("../docs/sample-report.json");
  expect(coerce(SCHEMA as object, sample)).toEqual(sample);
});

test("session label with dots survives", async () => {
  const t = await makeSession("k", "kaf.1", 1);
  expect(await verifySession("k", t, 2)).toBe("kaf.1");
});
