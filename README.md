# aegis-lib-tide

潮位観測情報 (気象庁「潮位観測情報」) の取り込みライブラリ。
Aegis ハブ (aegis-alert-system) の `src/sources/tide.ts` / `src/convert/tide.ts`
から分離した種別ライブラリの雛形 (判断記録 35 の種別)。

- 変換 (`convert`): データ時刻・観測点マスタ・観測値 JSON の構造化解釈。
  解釈健全性 (parse-health) を満たさない応答は `ok: false` で返す
- 巡回 (`source`): `TideSource#fetchSnapshots()` が観測点ごとの下書き
  (TideDraft) と、健全に取得できた観測点の集合 (fetchedScopes) を返す。
  観測点単位の失敗はその観測点だけを見送る。観測休止中などで観測値が
  空の観測点は失敗ではなく「観測なし」として見送り、emptyScopes に
  集める (変換は ok のまま value: null を返す。判断記録 38)
- 型 (`types`): `TideEvent` / `TideDraft` / `TideStandardState`
  (封筒 `A2sEventBase` は aegis-lib-core が正)

依存: `aegis-lib-core` (ログ・JSON 取得・封筒型)

Python 版: 兄弟リポジトリ `aegis-lib-tide-py` (同じフィクスチャを
契約として、出力の一致を契約テストで固定している。二言語方針は
`https://github.com/aegis-app/aegis-lib-core/blob/main/SPLIT-PLAN.md` 参照)

## 使い方

```ts
import { TideSource } from "aegis-lib-tide";

const snapshots = await new TideSource().fetchSnapshots();
for (const draft of snapshots.drafts) {
  console.log(draft.stationName, draft.levelCm, draft.standardState);
}
```

```python
# Python 版 (aegis-lib-tide-py)
from aegis_lib_tide import TideSource

snapshots = TideSource().fetch_snapshots()
for draft in snapshots.drafts:
    print(draft.station_name, draft.level_cm, draft.standard_state)
```

## テスト

```sh
npm test   # tsc ビルド + node --test (18件、実フィクスチャ使用)
```
