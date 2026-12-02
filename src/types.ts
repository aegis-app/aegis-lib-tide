// ==========================================
// 🌊 潮位観測情報のイベント型
// ==========================================
// 📌 ハブの types.ts から分離 (判断記録 35 の種別)。封筒
// (A2sEventBase) は aegis-lib-core が正で、本ファイルは潮位
// 固有の形だけを持つ
import type { A2sEventBase } from "aegis-lib-core";

// 🌊 潮位の基準との位置づけ。区域に基準潮位が無い場合は
// "unknown"、基準未満は "below"、level4 (警報級) 以上は
// "above-level4"、level5 (特別警報級) 以上は "above-level5"
export type TideStandardState = "above-level5" | "above-level4" | "below" | "unknown";

// 🌊 潮位観測情報 (気象庁「潮位観測情報」の観測点ごとの最新値。
// 河川・ダムと同じ「最新値の参照データ」型で、観測点の数だけ
// 常時存在する。判断記録 35)
export interface TideEvent extends A2sEventBase {
  kind: "tide";
  // 🔢 観測点コード (例: 函館 "102331")。同一視キーは
  // "tide:<観測点コード>"
  stationCode: string;
  // 🗾 観測点名
  stationName: string;
  // 🏢 運営主体の種別コード (jma / phb / jcg など出典の表記)
  operatorType: string;
  // 🏢 運営主体名 (気象庁 / 国土交通省港湾局 / 海上保安庁 など)
  operatorName: string;
  // 📍 住所 (出典の表記のまま)
  address: string;
  // 📍 緯度・経度
  lat: number;
  lon: number;
  // 🏙️ 所在市町村コード (class20) と名称
  cityCode: string;
  cityName: string;
  // ⚠️ 高潮警報区域コード (class30)
  warningAreaCode: string;
  // ⚠️ 区域の基準潮位 (cm)。level4 = 警報級、level5 = 特別
  // 警報級。区域に基準が無い場合は null
  standardLevel4Cm: number | null;
  standardLevel5Cm: number | null;
  // ⚠️ 最新潮位と基準の位置づけ
  standardState: TideStandardState;
  // 🕐 最新の観測時刻 (ISO 8601)
  observedAt: string;
  // 🔢 最新の観測潮位 (cm、観測点の基準面。多くは TP)
  levelCm: number;
  // 🔢 最新の天文潮位 (cm。観測潮位 − 偏差で復元した値)
  astroCm: number;
  // 🔢 最新の潮位偏差 (cm)
  departureCm: number;
  // 🔢 その日 (JST) の最大の観測潮位 (cm)
  maxLevelCm: number;
  // 🔢 その日 (JST) の最大の潮位偏差 (cm)
  maxDepartureCm: number;
  // 🕐 代表時刻 (= observedAt)
  time: string;
  // 🌐 出典 (観測値 JSON) の URL
  sourceUrl: string;
}

export type TideDraft = Omit<TideEvent, "id" | "source" | "sources" | "receivedAt" | "updatedAt">;
