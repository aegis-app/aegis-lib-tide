// ==========================================
// 🧪 テスト: 潮位観測情報の変換 (気象庁 JSON → 構造化データ)
// ==========================================
// 📌 フィクスチャは 2026-12-03 に気象庁「潮位観測情報」の
// 実 JSON から取得したもの (観測点マスタ全文、データ時刻、
// 函館 102331 と高松 177231 の 2026-12-02 の観測値)。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  buildTideObsUrl,
  parseTideAreaMaster,
  parseTideObs,
  parseTideTime,
  tideDateKey,
  tideStandardState,
} from "../src/convert.js";

function fixtureJson(name: string): unknown {
  return JSON.parse(
    readFileSync(new URL(`../../tests/fixtures/tide/${name}`, import.meta.url), "utf-8"),
  );
}

test("観測点マスタ: 実データは166観測点へ平坦化でき、函館・高松の基準が取れる", () => {
  const parsed = parseTideAreaMaster(fixtureJson("tide_area.json"));
  assert.ok(parsed.ok);
  assert.equal(parsed.value.length, 166);
  const hakodate = parsed.value.find((s) => s.code === "102331");
  assert.ok(hakodate);
  assert.equal(hakodate.name, "函館");
  assert.equal(hakodate.operatorType, "jma");
  assert.equal(hakodate.operatorName, "気象庁");
  assert.equal(hakodate.cityName, "函館市");
  assert.equal(hakodate.warningAreaCode, "01701200");
  assert.equal(hakodate.standardLevel4Cm, 130);
  assert.equal(hakodate.standardLevel5Cm, 180);
  assert.equal(hakodate.lat, 41.78167);
  assert.equal(hakodate.lon, 140.72472);
  const takamatsu = parsed.value.find((s) => s.code === "177231");
  assert.ok(takamatsu);
  assert.equal(takamatsu.standardLevel4Cm, 170);
  assert.equal(takamatsu.standardLevel5Cm, 230);
  // 🏢 運営主体は気象庁だけではない (港湾局・海上保安庁を含む)
  const types = new Set(parsed.value.map((s) => s.operatorType));
  assert.ok(types.has("phb"));
  assert.ok(types.has("jcg"));
});

test("観測点マスタ: 形が崩れた入力は解釈失敗にする (成功扱いにしない)", () => {
  assert.equal(parseTideAreaMaster(null).ok, false);
  assert.equal(parseTideAreaMaster("<html>error</html>").ok, false);
  assert.equal(parseTideAreaMaster({}).ok, false); // 市町村が無さすぎる
  assert.equal(
    parseTideAreaMaster({ "0120200": { name: "函館市", class30s: [] } }).ok,
    false,
  );
});

test("データ時刻: 実データが解釈でき、日付キーが JST の暦日になる", () => {
  const parsed = parseTideTime(fixtureJson("tide_time.json"));
  assert.ok(parsed.ok);
  assert.equal(tideDateKey(parsed.value.timeIso), "20261203");
  // 🕐 UTC で前日になる時刻でも JST の日付を取る
  assert.equal(tideDateKey("2026-12-02T16:30:00.000Z"), "20261203");
  assert.equal(parseTideTime({ time: "not-a-date" }).ok, false);
  assert.equal(parseTideTime({}).ok, false);
});

test("観測値: 函館の実データから最新値・天文潮位・当日最大が取れる", () => {
  const parsed = parseTideObs(fixtureJson("obs_20261202_102331.json"), "102331");
  assert.ok(parsed.ok);
  assert.ok(parsed.value);
  // 📌 2026-12-02 の最終点 (23:59:45 JST = 14:59:45 UTC)
  assert.equal(parsed.value.observedAt, "2026-12-02T14:59:45.000Z");
  assert.equal(parsed.value.levelCm, -27);
  assert.equal(parsed.value.departureCm, -10);
  assert.equal(parsed.value.astroCm, -17); // 観測 − 偏差で復元
  assert.equal(parsed.value.maxLevelCm, 0);
  assert.equal(parsed.value.maxDepartureCm, 7);
});

test("観測値: 高松の実データは大きな潮位差でもそのまま取れる", () => {
  const parsed = parseTideObs(fixtureJson("obs_20261202_177231.json"), "177231");
  assert.ok(parsed.ok);
  assert.ok(parsed.value);
  assert.equal(parsed.value.levelCm, -61);
  assert.equal(parsed.value.departureCm, -5);
  assert.equal(parsed.value.maxLevelCm, 84);
  assert.equal(parsed.value.maxDepartureCm, 4);
});

test("観測値: 末尾の欠測は最後の有効な観測へ寄せる", () => {
  const parsed = parseTideObs(
    {
      time: "2026-12-02T00:00:00+09:00",
      station_code: "102331",
      interval: 15,
      tide: [10, 20, null],
      departure: [1, 2, null],
    },
    "102331",
  );
  assert.ok(parsed.ok);
  assert.ok(parsed.value);
  assert.equal(parsed.value.levelCm, 20);
  assert.equal(parsed.value.observedAt, "2026-12-01T15:00:15.000Z");
});

test("観測値: 形式異常は解釈失敗にする (空で成功しない)", () => {
  const base = {
    time: "2026-12-02T00:00:00+09:00",
    station_code: "102331",
    interval: 15,
    tide: [10],
    departure: [1],
  };
  assert.equal(parseTideObs(null, "102331").ok, false);
  assert.equal(parseTideObs({ ...base, station_code: "999999" }, "102331").ok, false);
  assert.equal(parseTideObs({ ...base, interval: 0 }, "102331").ok, false);
  assert.equal(parseTideObs({ ...base, tide: [10, 11] }, "102331").ok, false); // 長さ不一致
  assert.equal(parseTideObs({ ...base, tide: ["10"] }, "102331").ok, false);
});

test("観測値: 観測休止中の空ファイルは解釈失敗ではなく観測なし (null) になる", () => {
  // 📌 2026-12-03 に実測した熊本 188604 の空ファイルそのまま
  const parsed = parseTideObs(fixtureJson("obs_empty_188604.json"), "188604");
  assert.ok(parsed.ok);
  assert.equal(parsed.value, null);
});

test("観測値: 片方だけ空の長さ不一致は解釈失敗のまま (理由文も不変)", () => {
  const base = {
    time: "2026-12-03T00:00:00+09:00",
    station_code: "188604",
    interval: 15,
  };
  const tideEmpty = parseTideObs({ ...base, tide: [], departure: [1] }, "188604");
  assert.equal(tideEmpty.ok, false);
  if (!tideEmpty.ok) {
    assert.equal(tideEmpty.reason, "観測値の配列長が想定と違います (tide 0 / departure 1)");
  }
  const departureEmpty = parseTideObs({ ...base, tide: [10], departure: [] }, "188604");
  assert.equal(departureEmpty.ok, false);
  if (!departureEmpty.ok) {
    assert.equal(departureEmpty.reason, "観測値の配列長が想定と違います (tide 1 / departure 0)");
  }
});

test("観測値: 非空なのに全要素 null は観測なしではなく解釈失敗のまま", () => {
  // 📌 出典の観測なしの形は「空配列」であって「全 null」では
  // ない。形式変更を観測なしに化けさせない (判断記録 37・38)
  const parsed = parseTideObs(
    {
      time: "2026-12-03T00:00:00+09:00",
      station_code: "188604",
      interval: 15,
      tide: [null, null],
      departure: [null, null],
    },
    "188604",
  );
  assert.equal(parsed.ok, false);
  if (!parsed.ok) {
    assert.equal(parsed.reason, "観測値に有効な観測点がありません");
  }
});

test("基準との位置づけ: level5 / level4 / 基準未満 / 基準なし", () => {
  assert.equal(tideStandardState(180, 130, 180), "above-level5");
  assert.equal(tideStandardState(150, 130, 180), "above-level4");
  assert.equal(tideStandardState(100, 130, 180), "below");
  assert.equal(tideStandardState(100, null, null), "unknown");
  assert.equal(tideStandardState(200, null, 180), "above-level5");
});

test("観測値 URL は日付と観測点コードから組み立てる", () => {
  assert.equal(
    buildTideObsUrl("20261202", "102331"),
    "https://www.jma.go.jp/bosai/tidelevel/data/tide/tide_obs_20261202_102331.json",
  );
});
