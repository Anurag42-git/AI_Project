import Link from 'next/link';

const TORN_POLYGON = `polygon(${Array.from({ length: 41 }, (_, i) => `${(i * 2.5).toFixed(1)}% ${i % 2 === 0 ? '0%' : '100%'}`).join(', ')})`;

export default function Home() {
  return (
    <div className="genie-shell">
      <header className="topbar">
        <Link href="/" className="brand" aria-label="Twiggy Genie home">
          <span className="brand-mark" aria-hidden="true">
            TG
          </span>
          <span className="brand-name">Twiggy Genie</span>
          <span className="brand-tag">KITCHEN COUNTER</span>
        </Link>
        <nav className="topnav" aria-label="Account">
          <Link className="nav-link" href="/settings">
            Settings
          </Link>
          <Link className="nav-link" href="/login">
            Log in
          </Link>
        </nav>
      </header>

      <main className="home-main">
        <section className="home-hero">
          <div>
            <p className="eyebrow">One kitchen · three doors · six cities</p>
            <h1>
              Food from any chat.
              <br />
              <em>Safety from the kitchen.</em>
            </h1>
            <p className="home-lede">
              Twiggy Genie is a food-delivery agent with one safety-checked service layer behind three doors: a web
              chat that streams its tool calls, a REST API, and a remote MCP server at <code>/mcp</code>. Allergen,
              diet, budget and confirmation rules are enforced on the server — never trusted to the model.
            </p>
            <div className="home-cta">
              <Link className="btn btn-chilli" href="/genie">
                Open Genie
              </Link>
              <Link className="btn btn-ghost" href="/signup">
                Create an account
              </Link>
              <Link className="btn btn-ghost" href="/settings">
                MCP tokens
              </Link>
            </div>
          </div>

          <div className="home-ticket" aria-hidden="true">
            <div className="ticket-hanger">
              <span className="ticket-hanger-bar" />
              <span className="ticket-clip" />
            </div>
            <div className="home-ticket-head">
              <span>Kitchen ticket</span>
              <span>Bengaluru · Open now</span>
            </div>
            <div className="home-ticket-row">
              <span>1×</span>
              <span>Mysore Masala Dosa</span>
              <span className="dotted-leader" />
              <span>₹343</span>
            </div>
            <div className="home-ticket-row">
              <span>1×</span>
              <span>Gulab Jamun</span>
              <span className="dotted-leader" />
              <span>₹148</span>
            </div>
            <div className="home-ticket-row">
              <span>2×</span>
              <span>Masala Chai</span>
              <span className="dotted-leader" />
              <span>₹98</span>
            </div>
            <div className="home-ticket-total">
              <span>TOTAL</span>
              <span>₹589</span>
            </div>
            <div className="torn-edge" style={{ clipPath: TORN_POLYGON }} />
          </div>
        </section>

        <section className="home-features order-line" aria-label="How it works">
          <article className="home-feature order-step">
            <span className="order-step-number" aria-hidden="true">01</span>
            <div className="order-step-copy">
              <p className="eyebrow">Ask in plain words</p>
              <h2>Chat with Genie</h2>
              <p>
                Say what you feel like eating. Genie searches open kitchens, adds to your ticket and previews the order
                with a total and ETA. Every tool call is shown as a kitchen stamp you can expand.
              </p>
            </div>
          </article>
          <article className="home-feature order-step">
            <span className="order-step-number" aria-hidden="true">02</span>
            <div className="order-step-copy">
              <p className="eyebrow">Confirm with one tap</p>
              <h2>Nothing places itself</h2>
              <p>
                A single-use confirmation is bound to you and your cart for 10 minutes. The order tool is only released
                after you say yes in a later turn — and the server checks every rule again inside a locked transaction.
              </p>
            </div>
          </article>
          <article className="home-feature order-step">
            <span className="order-step-number" aria-hidden="true">03</span>
            <div className="order-step-copy">
              <p className="eyebrow">Or bring your own client</p>
              <h2>MCP at <code>/mcp</code></h2>
              <p>
                Create a personal token in Settings and connect Claude or any Streamable HTTP MCP client. The same
                twelve tools, the same guardrails, typed inputs and outputs.
              </p>
            </div>
          </article>
        </section>
      </main>
    </div>
  );
}
