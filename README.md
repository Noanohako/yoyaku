# NOABOX町田 個室予約システム

お客様の予約ページ（`/`）と、店舗画面（`/admin/`）のプログラムです。
Cloudflare Pages（サーバー）、D1（データベース）、Resend（メール）で動きます。

## 設定手順

Cloudflareの画面の名前や位置は、変わることがあります。

### 1. GitHubに入れる
1. GitHubで **Private** のリポジトリを作ります（例：`noabox-yoyaku`）。README は追加しません。
2. 「uploading an existing file」を押し、展開したフォルダの**中身**（`functions`、`public`、`README.md`）をまとめてドラッグします。
3. 「Commit changes」を押します。`functions` と `public` が一番上の階層に見えれば成功です。

### 2. Cloudflare Pagesにつなぐ
1. Workers & Pages で **Pages** のプロジェクトを新しく作り、GitHubのリポジトリを選びます。
2. 設定は次のとおりです。

| 項目 | 入力 |
| --- | --- |
| Framework preset | None |
| Build command | 空欄 |
| Build output directory | `public` |

3. デプロイします。この時点では「準備中です」と表示されれば正常です。

### 3. データベースをつなぐ
1. D1 で、データベース `noabox-yoyaku` を作ります。
2. Pagesのプロジェクトの Settings > Bindings > Add で D1 database を選びます。
3. Variable name は `DB`（大文字）、データベースは `noabox-yoyaku` にします。

表は、最初に予約ページを開いたときに自動で作られます。

### 4. 変数を登録する
Settings の Variables and Secrets に、Production 用として登録します。

| 名前 | 種類 | 内容 |
| --- | --- | --- |
| `ADMIN_PASSWORD` | Secret | 店舗画面のパスワード（12文字以上） |
| `RESEND_API_KEY` | Secret | Resendで発行したキー（権限は Full access） |
| `MAIL_FROM` | Text | `NOABOX町田 <yoyaku@mail.noabox.jp>` |
| `SHOP_MAIL` | Text | 予約通知を受け取る店舗のアドレス |
| `SITE_URL` | Text | `https://yoyaku.noabox.jp` |

**登録後は Deployments から再デプロイします。** しないと反映されません。

### 5. メールのドメインを認証する
1. Resend の Domains で `mail.noabox.jp` を追加します。
2. 表示されたレコードを、`noabox.jp` のDNSに**追加**します。今あるレコードは消しません。
3. Verified になったら、店舗画面の「設定」からテストメールを送ります。

### 6. 予約ページのURLをつなぐ
1. **先に** Pages の Custom domains で `yoyaku.noabox.jp` を追加します。
2. **次に** DNSへ CNAME を追加します。名前は `yoyaku`、値は `（プロジェクト名）.pages.dev` です。

順番が逆だと、エラー（522）になります。

### 7. Googleカレンダーで見る（使う場合だけ）
`google-calendar/カレンダー連携.gs` を Google Apps Script に貼り付けて使います。
手順は、そのファイルの先頭にあります。Cloudflareには `CALENDAR_TOKEN`（Secret）を登録します。

## 公開前の確認
- [ ] 料金、営業時間、年末年始などの休業日を「設定」で確認した
- [ ] `public/privacy.html` の内容を会社で確認した
- [ ] スマホで予約、変更、キャンセルを試し、メールが届いた
- [ ] STORESと同じ部屋を両方で受け付けていない
- [ ] STORESに残る予約を、店舗画面に入力した
- [ ] テストの予約をキャンセルした

## 運用
- 月1回、店舗画面の「設定」から全期間のCSVを保存します。
- D1は、無料プランで過去7日分まで復元できます（Time Travel）。
- スタッフが辞めたら `ADMIN_PASSWORD` を変えて再デプロイします。全員がログアウトされます。
- 前日18時のリマインドは、予約の時点で30日以内に送るものだけ設定されます。
- メールの送信に失敗した予約は、予約表の上に表示されます。
再デプロイ
