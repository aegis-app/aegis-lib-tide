// ==========================================
// 🌊 潮位観測情報 (気象庁「潮位観測情報」) の変換
// ==========================================
// 📌 気象庁の防災サイト「潮位観測情報」(bosai/tidelevel) が
// 読む JSON を構造化データへ変換する (判断記録 35)。Lアラートの
// 「潮位情報」は組織向け審査制のため、同じ観測網を気象庁の
// 公開 JSON から直接取る代替経路である。
// 📌 出典の形:
// - データ時刻: data/tide/tide_time.json = {"time": ISO}
// - 観測点マスタ: const/tide_area.json = 市町村 (class20) →
//   高潮警報区域 (class30、基準潮位 level4/level5 を持つ) →
//   観測点 (コード・名称・運営主体・住所・緯度経度)
// - 観測値: data/tide/tide_obs_<YYYYMMDD>_<観測点コード>.json =
//   {time (日の開始), station_code, interval (秒), tide[], departure[]}
//   tide は観測潮位 (cm、基準面は観測点ごとの TP 等)、departure は
//   天文潮位との偏差 (cm)。天文潮位は tide - departure で復元する
// 📌 解釈健全性 (parse-health) が要: 構造が基準から外れた場合は
// ok: false を返し、呼び出し側はその範囲の更新を見送る。観測が
// 静穏 (偏差が小さい) ことと解釈失敗を取り違えないため、検証は
// 値の大小ではなく構造 (型・件数・配列の対応) で行う

import type { TideStandardState } from "./types.js";

// ✅ パース結果 (ok: false は解釈健全性の失敗。理由はログ用)
export type TideParse<T> =
  | { ok: true; value: T }
  | { ok: false; reason: string };

function fail<T>(reason: string): TideParse<T> {
  return { ok: false, reason };
}

// 🌐 出典 URL
export const TIDE_TIME_URL =
  "https://www.jma.go.jp/bosai/tidelevel/data/tide/tide_time.json";
export const TIDE_AREA_URL =
  "https://www.jma.go.jp/bosai/tidelevel/const/tide_area.json";
export const TIDE_PAGE_URL = "https://www.jma.go.jp/bosai/tidelevel/";

// 🌐 観測値ファイルの URL (日付は JST の YYYYMMDD)
export function buildTideObsUrl(dateKey: string, stationCode: string): string {
  return `https://www.jma.go.jp/bosai/tidelevel/data/tide/tide_obs_${dateKey}_${stationCode}.json`;
}

// 🗾 観測点マスタ (tide_area.json を平坦化した1観測点分)
export interface TideStationMaster {
  // 🔢 観測点コード (例: 函館 "102331")
  code: string;
  // 🗾 観測点名 (例: 函館)
  name: string;
  // 🏢 運営主体の種別コード (jma / phb / jcg / gsi など)
  operatorType: string;
  // 🏢 運営主体名 (気象庁 / 国土交通省港湾局 / 海上保安庁 など)
  operatorName: string;
  // 📍 住所 (出典の表記のまま)
  addr: string;
  // 📍 緯度・経度
  lat: number;
  lon: number;
  // 🏙️ 所在市町村コード (class20) と名称
  cityCode: string;
  cityName: string;
  // ⚠️ 高潮警報区域コード (class30)
  warningAreaCode: string;
  // ⚠️ 区域の基準潮位 (cm)。level4 = 警報級、level5 = 特別警報級。
  // 区域に基準が無い場合は null
  standardLevel4Cm: number | null;
  standardLevel5Cm: number | null;
}

// 🔢 有限数かどうか (null や欠落は false)
function isFiniteNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

// 🔢 基準潮位を読む (数値でなければ null)
function standardLevel(v: unknown): number | null {
  return isFiniteNumber(v) ? v : null;
}

// 🗾 観測点マスタを平坦化する。構造の健全性として、市町村・
// 観測点の件数が実勢 (市町村 680・観測点 166) から大きく
// 外れていないことと、全観測点がコード・名称・座標を持つ
// ことを要求する (形式変更を「観測点ゼロ」と誤読しない)
export function parseTideAreaMaster(json: unknown): TideParse<TideStationMaster[]> {
  if (typeof json !== "object" || json === null || Array.isArray(json)) {
    return fail("観測点マスタがオブジェクトではありません");
  }
  const root = json as Record<string, unknown>;
  const cityCodes = Object.keys(root);
  if (cityCodes.length < 100) {
    return fail(`観測点マスタの市町村数が想定より少なすぎます (${cityCodes.length} 件)`);
  }
  const stations: TideStationMaster[] = [];
  const seen = new Set<string>();
  for (const cityCode of cityCodes) {
    const city = root[cityCode];
    if (typeof city !== "object" || city === null || Array.isArray(city)) {
      return fail(`観測点マスタの市町村 ${cityCode} がオブジェクトではありません`);
    }
    const cityRec = city as Record<string, unknown>;
    const cityName = cityRec.name;
    const class30s = cityRec.class30s;
    if (typeof cityName !== "string" || cityName === "" || !Array.isArray(class30s)) {
      return fail(`観測点マスタの市町村 ${cityCode} の形が想定と違います`);
    }
    for (const area of class30s) {
      if (typeof area !== "object" || area === null || Array.isArray(area)) {
        return fail(`観測点マスタの警報区域 (市町村 ${cityCode}) がオブジェクトではありません`);
      }
      const areaRec = area as Record<string, unknown>;
      const areaCode = areaRec.code;
      // 📌 観測点を持たない警報区域は stations 自体が無い
      // (719区域のうち観測点があるのは158区域)。欠落は空として
      // 読むが、配列でない値が入っていたら形式変更として失敗する
      const areaStations = areaRec.stations ?? [];
      if (typeof areaCode !== "string" || areaCode === "" || !Array.isArray(areaStations)) {
        return fail(`観測点マスタの警報区域 (市町村 ${cityCode}) の形が想定と違います`);
      }
      const standard =
        typeof areaRec.standard === "object" && areaRec.standard !== null
          ? (areaRec.standard as Record<string, unknown>)
          : {};
      const level4 = standardLevel(standard.level4);
      const level5 = standardLevel(standard.level5);
      for (const st of areaStations) {
        if (typeof st !== "object" || st === null || Array.isArray(st)) {
          return fail(`観測点マスタの観測点 (区域 ${areaCode}) がオブジェクトではありません`);
        }
        const stRec = st as Record<string, unknown>;
        const code = stRec.code;
        const name = stRec.name;
        if (typeof code !== "string" || code === "" || typeof name !== "string" || name === "") {
          return fail(`観測点マスタの観測点 (区域 ${areaCode}) にコードまたは名称がありません`);
        }
        if (!isFiniteNumber(stRec.lat) || !isFiniteNumber(stRec.lon)) {
          return fail(`観測点マスタの観測点 ${code} に座標がありません`);
        }
        if (seen.has(code)) continue; // 同一観測点の重複掲載は先勝ち
        seen.add(code);
        stations.push({
          code,
          name,
          operatorType: typeof stRec.type === "string" ? stRec.type : "",
          operatorName: typeof stRec.typeName === "string" ? stRec.typeName : "",
          addr: typeof stRec.addr === "string" ? stRec.addr : "",
          lat: stRec.lat,
          lon: stRec.lon,
          cityCode,
          cityName,
          warningAreaCode: areaCode,
          standardLevel4Cm: level4,
          standardLevel5Cm: level5,
        });
      }
    }
  }
  if (stations.length < 100) {
    return fail(`観測点マスタの観測点数が想定より少なすぎます (${stations.length} 件)`);
  }
  return { ok: true, value: stations };
}

// 🕐 データ時刻 (tide_time.json) を読む
export function parseTideTime(json: unknown): TideParse<{ timeIso: string }> {
  if (typeof json !== "object" || json === null || Array.isArray(json)) {
    return fail("データ時刻がオブジェクトではありません");
  }
  const time = (json as Record<string, unknown>).time;
  if (typeof time !== "string" || !Number.isFinite(Date.parse(time))) {
    return fail("データ時刻の time が解釈できません");
  }
  return { ok: true, value: { timeIso: new Date(Date.parse(time)).toISOString() } };
}

// 🗓️ ISO 時刻から JST の日付キー (YYYYMMDD) を作る。観測値
// ファイル名の日付は JST の暦日であるため、UTC へ寄せた
// ISO から +9 時間して日付を取る
export function tideDateKey(timeIso: string): string {
  const jst = new Date(Date.parse(timeIso) + 9 * 60 * 60 * 1000);
  const mm = String(jst.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(jst.getUTCDate()).padStart(2, "0");
  return `${jst.getUTCFullYear()}${mm}${dd}`;
}

// 🌊 観測値 (観測点×日) の解釈結果
export interface TideObs {
  // 🔢 観測点コード
  stationCode: string;
  // 🕐 最新の観測時刻 (ISO 8601)
  observedAt: string;
  // 🔢 最新の観測潮位 (cm、観測点の基準面)
  levelCm: number;
  // 🔢 最新の天文潮位 (cm。観測潮位 − 偏差で復元)
  astroCm: number;
  // 🔢 最新の潮位偏差 (cm)
  departureCm: number;
  // 🔢 その日の最大の観測潮位 (cm)
  maxLevelCm: number;
  // 🔢 その日の最大の潮位偏差 (cm)
  maxDepartureCm: number;
}

// 🌊 観測値ファイルを読む。検証: 観測点コードの一致、間隔が
// 正の数、tide / departure が同じ長さの配列で要素は数値か
// null、有効な観測 (両方が数値の点) が1つ以上あること。
// 📌 例外として、観測休止中の観測点は出典が包 (time /
// station_code / interval) は健全なまま tide / departure を
// 両方とも空配列で返す (2026-12-03 に熊本 188604・浦河
// 102282・八代 188602 ほか9点で実測)。これは「その日は観測
// 値が公表されていない」正当な状態であり、解釈失敗では
// なく value: null (観測なし) として返す (判断記録 38)。
// 包の検証を通った後の空だけを観測なしと認めるため、形式
// 変更が空に化けることはない。非空なのに全要素 null の
// ファイルは出典の観測なしの形ではないため、従来どおり
// 解釈失敗にする (判断記録 37)
export function parseTideObs(json: unknown, expectedCode: string): TideParse<TideObs | null> {
  if (typeof json !== "object" || json === null || Array.isArray(json)) {
    return fail("観測値がオブジェクトではありません");
  }
  const rec = json as Record<string, unknown>;
  if (rec.station_code !== expectedCode) {
    return fail(`観測値の観測点コードが一致しません (${String(rec.station_code)})`);
  }
  const dayStartMs = typeof rec.time === "string" ? Date.parse(rec.time) : NaN;
  if (!Number.isFinite(dayStartMs)) {
    return fail("観測値の time が解釈できません");
  }
  const interval = rec.interval;
  if (!isFiniteNumber(interval) || interval <= 0 || interval > 3600) {
    return fail(`観測値の interval が想定と違います (${String(interval)})`);
  }
  const tide = rec.tide;
  const departure = rec.departure;
  if (!Array.isArray(tide) || !Array.isArray(departure)) {
    return fail("観測値の tide / departure が配列ではありません");
  }
  if (tide.length !== departure.length || tide.length > 200000) {
    return fail(`観測値の配列長が想定と違います (tide ${tide.length} / departure ${departure.length})`);
  }
  if (tide.length === 0) {
    // 🌊 観測休止中の観測点: 包は健全で観測値だけが空 =
    // その日の観測値が公表されていない (観測なし)
    return { ok: true, value: null };
  }
  let latestIdx = -1;
  let maxLevel = -Infinity;
  let maxDeparture = -Infinity;
  for (let i = 0; i < tide.length; i++) {
    const t = tide[i];
    const d = departure[i];
    if ((t !== null && !isFiniteNumber(t)) || (d !== null && !isFiniteNumber(d))) {
      return fail(`観測値の要素に数値でないものがあります (index ${i})`);
    }
    if (t !== null && t > maxLevel) maxLevel = t;
    if (d !== null && d > maxDeparture) maxDeparture = d;
    if (t !== null && d !== null) latestIdx = i;
  }
  if (latestIdx < 0) {
    return fail("観測値に有効な観測点がありません");
  }
  const levelCm = tide[latestIdx] as number;
  const departureCm = departure[latestIdx] as number;
  return {
    ok: true,
    value: {
      stationCode: expectedCode,
      observedAt: new Date(dayStartMs + latestIdx * interval * 1000).toISOString(),
      levelCm,
      astroCm: levelCm - departureCm,
      departureCm,
      maxLevelCm: maxLevel,
      maxDepartureCm: maxDeparture,
    },
  };
}

// ⚠️ 現在潮位と区域基準の位置づけ (語彙は types.ts の
// TideStandardState)。基準が無い区域は "unknown"、基準未満は
// "below"、level4 以上は "above-level4"、level5 以上は
// "above-level5" (特別警報級)
export function tideStandardState(
  levelCm: number,
  standardLevel4Cm: number | null,
  standardLevel5Cm: number | null,
): TideStandardState {
  if (standardLevel4Cm === null && standardLevel5Cm === null) return "unknown";
  if (standardLevel5Cm !== null && levelCm >= standardLevel5Cm) return "above-level5";
  if (standardLevel4Cm !== null && levelCm >= standardLevel4Cm) return "above-level4";
  return "below";
}
