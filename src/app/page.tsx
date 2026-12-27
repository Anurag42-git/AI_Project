import Link from 'next/link';

export default function Home() {
  return (
    <main className="wrap" style={{ padding: '48px 20px' }}>
      <p className="eyebrow">Twiggy Genie</p>
      <h1 style={{ fontSize: 40, lineHeight: 1.05, margin: '8px 0 12px' }}>
        Food from 6 cities, ordered from any chat.
      </h1>
      <p style={{ maxWidth: 560 }}>
        Twiggy Genie is a food-delivery agent with one safety-checked service layer behind three
        doors: this web chat, a REST API, and an MCP server at <code>/mcp</code>.
      </p>
      <p style={{ marginTop: 20, display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <Link className="btn btn-chilli" href="/genie">
          Open Genie
        </Link>
        <Link className="btn btn-ghost" href="/login">
          Log in
        </Link>
        <Link className="btn btn-ghost" href="/settings">
          MCP token settings
        </Link>
      </p>
    </main>
  );
}
