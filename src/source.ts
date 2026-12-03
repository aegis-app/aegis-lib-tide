// ==========================================
// 🌊 潮位観測情報 (気象庁「潮位観測情報」) の取り込み
// ==========================================
// 📌 気象庁の防災サイト「潮位観測情報」が読む JSON を巡回し、
// 観測点ごとの下書きを作る (判断記録 35)。変換は
// convert/tide.ts が担い、本ファイルは巡回と下書き化を行う。
// 📌 作法は有効集合型 (停電・通信障害と同じ):
// - 観測点をスコープとし、健全に取得できた観測点だけを
//   fetchedScopes に入れる
// - データ時刻・観測点マスタの取得や解釈に失敗した場合は
//   例外として全体を見送る (ハブ側が前回状態を保持する)
// - 観測点単位の失敗はその観測点だけを見送り、他の観測点の
//   更新は続ける (障害を「観測なし」と誤読しない)
// - 観測休止中で観測値が空の観測点 (判断記録 38) は失敗では
//   なく観測なしとして見送り、emptyScopes に集める。失敗と
//   同じく取得済みスコープには入れないため、ストアは前回
//   状態を保持する
// 📌 巡回量: マスタ (約140KB) + 観測点 166 件の当日ファイル
// (各最大約40KB)。出典の更新 (5〜10分) に合わせ既定10分間隔
// で、観測点ファイルは同時取得数を絞って並行取得する
import { fetchJson, logInfo, logWarn } from "aegis-lib-core";
import {
  TIDE_AREA_URL,
  TIDE_TIME_URL,
  buildTideObsUrl,
  parseTideAreaMaster,
  parseTideObs,
  parseTideTime,
  tideDateKey,
  tideStandardState,
} from "./convert.js";
import type { TideDraft } from "./types.js";

// 🌐 JSON の取得は共有基盤 (aegis-lib-core) の fetchJson を使う
// (User-Agent + 15秒タイムアウト。エラーメッセージの名乗りは
// 「気象庁」で従来どおり)
const fetchJsonDefault = (url: string): Promise<unknown> =>
  fetchJson(url, { label: "気象庁" });

export interface TideFetchOptions {
  fetchJson?: (url: string) => Promise<unknown>;
  // 🔄 観測点ファイルの同時取得数 (既定16)
  concurrency?: number;
}

// ⚠️ スコープ (観測点) 単位の失敗 (ストアはこの観測点の前回状態を保持する)
export interface TideFailure {
  scope: string;
  message: string;
}

export interface TideSnapshots {
  drafts: TideDraft[];
  fetchedScopes: string[];
  failures: TideFailure[];
  // 🌊 観測値が空だった観測点 (観測休止中など、その日の観測値が
  // 公表されていない観測点。判断記録 38)。失敗ではないため
  // failures には入れないが、取得済みスコープにも入れない
  emptyScopes: string[];
}

export class TideSource {
  private readonly fetchJson: (url: string) => Promise<unknown>;
  private readonly concurrency: number;

  constructor(options: TideFetchOptions = {}) {
    this.fetchJson = options.fetchJson ?? fetchJsonDefault;
    this.concurrency = options.concurrency ?? 16;
  }

  // 🔄 全観測点を巡回してスナップショットを作る
  async fetchSnapshots(): Promise<TideSnapshots> {
    // 🕐 データ時刻と観測点マスタは全体の前提のため、失敗したら
    // 全体を見送る (例外として呼び出し側へ返す)
    const time = parseTideTime(await this.fetchJson(TIDE_TIME_URL));
    if (!time.ok) throw new Error(`潮位のデータ時刻を解釈できませんでした: ${time.reason}`);
    const master = parseTideAreaMaster(await this.fetchJson(TIDE_AREA_URL));
    if (!master.ok) throw new Error(`潮位の観測点マスタを解釈できませんでした: ${master.reason}`);
    const dateKey = tideDateKey(time.value.timeIso);

    const drafts: TideDraft[] = [];
    const fetchedScopes: string[] = [];
    const failures: TideFailure[] = [];
    const emptyScopes: string[] = [];
    const stations = master.value;
    let cursor = 0;
    const worker = async (): Promise<void> => {
      while (cursor < stations.length) {
        const st = stations[cursor++];
        const url = buildTideObsUrl(dateKey, st.code);
        try {
          const obs = parseTideObs(await this.fetchJson(url), st.code);
          if (!obs.ok) {
            failures.push({ scope: st.code, message: obs.reason });
            logWarn(`潮位観測情報: 観測点 ${st.code} (${st.name}) の観測値を解釈できませんでした (この観測点は見送ります): ${obs.reason}`, "tide");
            continue;
          }
          if (obs.value === null) {
            // 🌊 観測休止中などで観測値が公表されていない観測点
            // (判断記録 38)。失敗ではないため failures には入れ
            // ず、取得済みスコープにも入れない (前回状態を保持)
            emptyScopes.push(st.code);
            continue;
          }
          const o = obs.value;
          drafts.push({
            kind: "tide",
            key: `tide:${st.code}`,
            stationCode: st.code,
            stationName: st.name,
            operatorType: st.operatorType,
            operatorName: st.operatorName,
            address: st.addr,
            lat: st.lat,
            lon: st.lon,
            cityCode: st.cityCode,
            cityName: st.cityName,
            warningAreaCode: st.warningAreaCode,
            standardLevel4Cm: st.standardLevel4Cm,
            standardLevel5Cm: st.standardLevel5Cm,
            standardState: tideStandardState(o.levelCm, st.standardLevel4Cm, st.standardLevel5Cm),
            observedAt: o.observedAt,
            levelCm: o.levelCm,
            astroCm: o.astroCm,
            departureCm: o.departureCm,
            maxLevelCm: o.maxLevelCm,
            maxDepartureCm: o.maxDepartureCm,
            time: o.observedAt,
            sourceUrl: url,
          });
          fetchedScopes.push(st.code);
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          failures.push({ scope: st.code, message });
          logWarn(`潮位観測情報: 観測点 ${st.code} (${st.name}) の取得に失敗しました (この観測点は見送ります): ${message}`, "tide");
        }
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(this.concurrency, stations.length) }, () => worker()),
    );
    if (emptyScopes.length > 0) {
      // 📌 観測なしは定常的に起こるため、観測点ごとの WARN は
      // 出さず巡回ごとに1行の INFO に集約する
      logInfo(
        `潮位観測情報: ${emptyScopes.length} 件の観測点は観測値が公表されていません (観測休止中など、前回状態を保持します): ${[...emptyScopes].sort().join(", ")}`,
        "tide",
      );
    }
    return { drafts, fetchedScopes, failures, emptyScopes };
  }
}

// 🌊 既定インスタンスでの取得 (ハブの既定取得関数)
let defaultSource: TideSource | null = null;
export function fetchTideSnapshots(): Promise<TideSnapshots> {
  defaultSource ??= new TideSource();
  return defaultSource.fetchSnapshots();
}
