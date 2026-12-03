// ==========================================
// 🧪 テスト: 潮位観測情報の取り込み (巡回と下書き化)
// ==========================================
// 📌 フィクスチャは実 JSON (tests/fixtures/tide/)。観測点
// 単位の失敗はその観測点だけを見送り、マスタ・データ時刻の
// 失敗は全体を見送る (例外) ことを固定する。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { TideSource } from "../src/source.js";
import {
  TIDE_AREA_URL,
  TIDE_TIME_URL,
  buildTideObsUrl,
} from "../src/convert.js";

function fixtureJson(name: string): unknown {
  return JSON.parse(
    readFileSync(new URL(`../../tests/fixtures/tide/${name}`, import.meta.url), "utf-8"),
  );
}

// 🌐 URL で振り分ける偽の取得関数。obs は函館・高松だけ実
// フィクスチャを返し、他の観測点は小さな合成観測を返す。
// emptyCodes の観測点は観測休止中の実フィクスチャ (熊本
// 188604 の空ファイル) を返す
function fakeFetchJson(failCodes: Set<string> = new Set(), emptyCodes: Set<string> = new Set()) {
  return async (url: string): Promise<unknown> => {
    if (url === TIDE_TIME_URL) return fixtureJson("tide_time.json");
    if (url === TIDE_AREA_URL) return fixtureJson("tide_area.json");
    const m = /tide_obs_(\d{8})_(\d+)\.json$/.exec(url);
    assert.ok(m, `想定外の URL: ${url}`);
    const code = m[2];
    if (failCodes.has(code)) throw new Error("404 を模した失敗");
    if (emptyCodes.has(code)) {
      // 📌 空ファイルは観測点コードを含むため、対象コードに差し替える
      return { ...(fixtureJson("obs_empty_188604.json") as Record<string, unknown>), station_code: code };
    }
    if (code === "102331") return fixtureJson("obs_20261202_102331.json");
    if (code === "177231") return fixtureJson("obs_20261202_177231.json");
    return {
      time: "2026-12-03T00:00:00+09:00",
      station_code: code,
      interval: 15,
      tide: [30, 31],
      departure: [3, 4],
    };
  };
}

test("全観測点の下書きが作られ、函館は実フィクスチャの値になる", async () => {
  const source = new TideSource({ fetchJson: fakeFetchJson() });
  const snapshots = await source.fetchSnapshots();
  assert.equal(snapshots.failures.length, 0);
  assert.equal(snapshots.emptyScopes.length, 0);
  assert.equal(snapshots.drafts.length, 166);
  assert.equal(snapshots.fetchedScopes.length, 166);
  const hakodate = snapshots.drafts.find((d) => d.stationCode === "102331");
  assert.ok(hakodate);
  assert.equal(hakodate.key, "tide:102331");
  assert.equal(hakodate.stationName, "函館");
  assert.equal(hakodate.levelCm, -27);
  assert.equal(hakodate.departureCm, -10);
  assert.equal(hakodate.astroCm, -17);
  assert.equal(hakodate.standardLevel4Cm, 130);
  assert.equal(hakodate.standardState, "below");
  assert.equal(hakodate.time, hakodate.observedAt);
  assert.equal(
    hakodate.sourceUrl,
    buildTideObsUrl("20261203", "102331"),
  );
});

test("観測点の取得失敗はその観測点だけを見送る", async () => {
  const source = new TideSource({ fetchJson: fakeFetchJson(new Set(["102331"])) });
  const snapshots = await source.fetchSnapshots();
  assert.equal(snapshots.drafts.length, 165);
  assert.ok(!snapshots.fetchedScopes.includes("102331"));
  assert.equal(snapshots.failures.length, 1);
  assert.equal(snapshots.failures[0].scope, "102331");
});

test("観測休止中の観測点は失敗ではなく観測なしとして見送る", async () => {
  // 📌 熊本 188604 の空ファイル (観測休止中) を混ぜる。通常の
  // 観測点だけ下書きになり、失敗にも取得済みスコープにも
  // 入らず emptyScopes にだけ集まる (判断記録 38)
  const source = new TideSource({
    fetchJson: fakeFetchJson(new Set(), new Set(["188604"])),
  });
  const snapshots = await source.fetchSnapshots();
  assert.equal(snapshots.failures.length, 0);
  assert.deepEqual(snapshots.emptyScopes, ["188604"]);
  assert.equal(snapshots.drafts.length, 165);
  assert.equal(snapshots.fetchedScopes.length, 165);
  assert.ok(!snapshots.fetchedScopes.includes("188604"));
  assert.ok(!snapshots.drafts.some((d) => d.stationCode === "188604"));
});

test("全観測点が観測なしなら取得済みスコープは空になる", async () => {
  // 📌 ハブ側は fetchedScopes が空の巡回を失敗として扱うため
  // (判断記録 38 の閾値)、ここではその前提だけを固定する
  const source = new TideSource({
    fetchJson: async (url: string): Promise<unknown> => {
      if (url === TIDE_TIME_URL) return fixtureJson("tide_time.json");
      if (url === TIDE_AREA_URL) return fixtureJson("tide_area.json");
      const m = /tide_obs_(\d{8})_(\d+)\.json$/.exec(url);
      assert.ok(m, `想定外の URL: ${url}`);
      return {
        ...(fixtureJson("obs_empty_188604.json") as Record<string, unknown>),
        station_code: m[2],
      };
    },
  });
  const snapshots = await source.fetchSnapshots();
  assert.equal(snapshots.drafts.length, 0);
  assert.equal(snapshots.fetchedScopes.length, 0);
  assert.equal(snapshots.failures.length, 0);
  assert.equal(snapshots.emptyScopes.length, 166);
});

test("マスタが解釈できない場合は全体を見送る (例外)", async () => {
  const source = new TideSource({
    fetchJson: async (url: string) => {
      if (url === TIDE_AREA_URL) return { broken: true };
      return fakeFetchJson()(url);
    },
  });
  await assert.rejects(() => source.fetchSnapshots(), /観測点マスタ/);
});

test("データ時刻が解釈できない場合は全体を見送る (例外)", async () => {
  const source = new TideSource({
    fetchJson: async (url: string) => {
      if (url === TIDE_TIME_URL) return { time: "garbage" };
      return fakeFetchJson()(url);
    },
  });
  await assert.rejects(() => source.fetchSnapshots(), /データ時刻/);
});
