export const guides = [
  {
    path: "/",
    title: "Taskly",
    text: "Taskly は課題と提出期限を管理し、通知で確認できるサービスです。課題と設定を利用するにはログインしてください。",
    terms: "タスク 提出 ログイン tasks deadlines notifications sign in",
    links: [
      ["ログイン", "/login/"],
      ["使い方と外部連携", "/guide/"],
    ],
  },
  {
    path: "/guide/",
    title: "Taskly ガイド",
    text: "Taskly の課題管理をカレンダー、MCP クライアント、REST API と連携できます。",
    terms: "guide integration tasks openapi REST 課題 API",
    links: [
      ["カレンダー連携", "/guide/calendar/"],
      ["MCP サーバー", "/guide/mcp/"],
      ["API リファレンス", "https://cdn.taskly.iy0306.com/docs/api/index.html"],
    ],
  },
  {
    path: "/guide/calendar/",
    title: "カレンダー連携",
    text: "ログイン後、設定の iCal ページで課題、授業時間割、年間行事の購読 URL を発行できます。購読 URL は本人用なので共有しないでください。",
    terms: "iCal calendar timetable 時間割 行事 購読",
    links: [["iCal 設定", "/settings/ical/"]],
  },
  {
    path: "/guide/mcp/",
    title: "Taskly MCP サーバー",
    text: "Streamable HTTP で Taskly MCP に接続し、課題、授業時間割、年間行事を扱えます。OAuth 対応の設定で接続するか、Taskly の設定画面で発行した MCP トークンを Bearer ヘッダーで送信してください。",
    terms: "OAuth MCP agent tool assignment schedule AI エージェント API",
    links: [
      ["MCP エンドポイント", "https://mcp.taskly.iy0306.com/mcp"],
      ["MCP 設定", "/settings/mcp/"],
    ],
  },
];
