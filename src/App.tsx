import { useMemo, useState } from "react";
import { Activity, ArrowUpRight, Check, ChevronDown, CircleHelp, Clapperboard, ExternalLink, Filter, LayoutDashboard, Plus, Search, Settings2, Sparkles, Target, Trash2, TrendingUp, X } from "lucide-react";
import { ProductCandidate, Verification, emptyVerification, hardFilterIssues, scoreLabel, totalScore, verificationLabels } from "./types";
import ContentPlanner from "./ContentPlanner";

const initial: ProductCandidate[] = [
  {
    id: "demo-kettle",
    name: "SUSTEAS Retro Electric Kettle",
    asin: "B0BM6F4LHB",
    category: "Kitchen",
    url: "https://www.amazon.com/dp/B0BM6F4LHB",
    notes: "Demo record from the initial product discussion. Verify current listing facts, assets and affiliate eligibility before production.",
    scores: { demand: 4, visual: 5, intent: 4, trust: 3, economics: 3, differentiation: 4, repeatability: 4 },
    verification: { ...emptyVerification },
    status: "Candidate",
    createdAt: new Date().toISOString()
  }
];

const emptyScores = { demand: 3, visual: 3, intent: 3, trust: 3, economics: 3, differentiation: 3, repeatability: 3 };
const criteria = [
  ["demand", "Demand signals", 20],
  ["visual", "Shorts visual potential", 20],
  ["intent", "Purchase intent", 20],
  ["trust", "Trust & evidence", 15],
  ["economics", "Affiliate economics", 10],
  ["differentiation", "Differentiation", 10],
  ["repeatability", "Repeatable angles", 5]
] as const;

type View = "Overview" | "Discover" | "Production" | "Analytics" | "Settings";

export default function App() {
  const [view, setView] = useState<View>("Overview");
  const [products, setProducts] = useState<ProductCandidate[]>(() => {
    try { const stored = JSON.parse(localStorage.getItem("picksy-products") || "null"); return Array.isArray(stored) ? stored.map((p: ProductCandidate) => ({ ...p, verification: { ...emptyVerification, ...(p.verification || {}) } })) : initial; } catch { return initial; }
  });
  const [query, setQuery] = useState("");
  const [showAdd, setShowAdd] = useState(false);
  const [draft, setDraft] = useState({ name: "", asin: "", category: "Kitchen", url: "", notes: "" });
  const [scores, setScores] = useState({ ...emptyScores });
  const [selected, setSelected] = useState<string | null>(null);
  const [discoveryCategory, setDiscoveryCategory] = useState("Kitchen");
  const [discovering, setDiscovering] = useState(false);
  const [discoveryError, setDiscoveryError] = useState("");
  const [lastDiscovery, setLastDiscovery] = useState("");

  const persist = (next: ProductCandidate[]) => {
    setProducts(next);
    localStorage.setItem("picksy-products", JSON.stringify(next));
  };
  const filtered = useMemo(() => products.filter(p =>
    [p.name, p.asin, p.category].join(" ").toLowerCase().includes(query.toLowerCase())
  ), [products, query]);
  const selectedProduct = products.find(p => p.id === selected);
  const shortlisted = products.filter(p => p.status === "Shortlisted").length;
  const avgScore = products.length ? Math.round(products.reduce((s, p) => s + totalScore(p.scores), 0) / products.length) : 0;

  const runDiscovery = async () => {
    setDiscovering(true);
    setDiscoveryError("");
    try {
      const response = await fetch("/api/discover-products", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category: discoveryCategory,
          excludeAsins: [...new Set(products.map(p => String(p.asin || "").trim().toUpperCase()).filter(asin => /^[A-Z0-9]{10}$/.test(asin)))]
        })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Product search failed.");
      const existing = new Set(products.map(p => p.asin));
      const fresh = (data.candidates as ProductCandidate[]).filter(p => !existing.has(p.asin));
      if (fresh.length) persist([...fresh, ...products]);
      setLastDiscovery(new Date(data.searchedAt).toLocaleString() + " · " + fresh.length + " new products saved");
      if (!fresh.length) setDiscoveryError("Search completed. All returned products are already in your list.");
    } catch (error) {
      setDiscoveryError(error instanceof Error ? error.message : "Product search failed.");
    } finally {
      setDiscovering(false);
    }
  };

  const addProduct = (e: React.FormEvent) => {
    e.preventDefault();
    const p: ProductCandidate = {
      id: crypto.randomUUID(), ...draft, scores: { ...scores }, verification: { ...emptyVerification }, status: "Candidate", createdAt: new Date().toISOString()
    };
    persist([p, ...products]);
    setShowAdd(false);
    setDraft({ name: "", asin: "", category: "Kitchen", url: "", notes: "" });
    setScores({ ...emptyScores });
    setSelected(p.id);
  };

  const updateStatus = (id: string, status: ProductCandidate["status"]) =>
    persist(products.map(p => p.id === id ? { ...p, status } : p));
  const updateVerification = (id: string, key: keyof Verification, value: boolean) =>
    persist(products.map(p => p.id === id ? { ...p, verification: { ...emptyVerification, ...(p.verification || {}), [key]: value } } : p));

  return <div className="shell">
    <aside className="sidebar">
      <div className="brand"><div className="brand-mark">P</div><div><strong>PICKSY</strong><span>STUDIO</span></div></div>
      <div className="workspace-label">WORKSPACE</div>
      <nav>
        {([
          ["Overview", LayoutDashboard],
          ["Discover", Search],
          ["Production", Clapperboard],
          ["Analytics", TrendingUp],
          ["Settings", Settings2]
        ] as const).map(([label, Icon]) => <button key={label} className={view === label ? "nav-item active" : "nav-item"} onClick={() => setView(label)}>
          <Icon size={17}/><span>{label}</span>{label === "Discover" && <b>{products.length}</b>}
        </button>)}
      </nav>
      <div className="sidebar-bottom"><div className="status-dot"/><span>Local workspace</span><span className="version">v0.1.0</span></div>
    </aside>

    <main className="main">
      <header className="topbar"><div className="breadcrumb">PICKSY <span>/</span> {view}</div><div className="top-actions"><span className="market-pill">🇺🇸 US MARKET</span><div className="avatar">P</div></div></header>
      <div className="content">
        {view === "Overview" && <>
          <div className="page-heading"><div><div className="eyebrow">YOUR PRODUCT INTELLIGENCE WORKSPACE</div><h1>Good finds start here.</h1><p>Discover useful products. Create better Shorts. Learn what works.</p></div><button className="primary" onClick={() => {setView("Discover");setShowAdd(true)}}><Plus size={16}/> Add product</button></div>
          <div className="stats-grid">
            <Stat icon={<Target/>} label="PRODUCT CANDIDATES" value={products.length.toString()} note="In your discovery list"/>
            <Stat icon={<Sparkles/>} label="SHORTLISTED" value={shortlisted.toString()} note="Ready for content planning"/>
            <Stat icon={<Activity/>} label="AVERAGE SCORE" value={avgScore ? avgScore + "/100" : "—"} note="Across all candidates"/>
            <Stat icon={<Clapperboard/>} label="VIDEOS PUBLISHED" value="0" note="Publishing not connected"/>
          </div>
          <div className="section-row"><div><h2>Discovery pipeline</h2><p>Track products from first look to content approval.</p></div><button className="text-button" onClick={() => setView("Discover")}>View all <ArrowUpRight size={15}/></button></div>
          <div className="pipeline">
            {["Candidate","Shortlisted","InProduction","Produced","Rejected"].map((s, i) => <div className="pipeline-cell" key={s}><span className="pipeline-num">{products.filter(p => p.status === s).length.toString().padStart(2,"0")}</span><span>{s}</span><div className={"pipeline-bar bar-"+i}/></div>)}
          </div>
          <div className="section-row"><div><h2>Recent discoveries</h2><p>Products saved to your local workspace.</p></div></div>
          <ProductTable products={products.slice(0,4)} onSelect={setSelected} />
          <div className="notice"><CircleHelp size={17}/><span><b>Human review is on.</b> PICKSY will not publish videos automatically in this initial version.</span></div>
        </>}

        {view === "Discover" && <>
          <div className="page-heading"><div><div className="eyebrow">PRODUCT INTELLIGENCE</div><h1>Discover products.</h1><p>Build an evidence-backed shortlist for your next Shorts.</p></div><button className="primary" onClick={() => setShowAdd(true)}><Plus size={16}/> Add product</button></div>
          <div className="toolbar"><div className="searchbox"><Search size={16}/><input placeholder="Search products, ASIN or category..." value={query} onChange={e => setQuery(e.target.value)}/></div><div className="filter-label"><Filter size={15}/> {filtered.length} products</div></div>
          <div className="discovery-controls"><label>Search category<select value={discoveryCategory} onChange={e => setDiscoveryCategory(e.target.value)}>{["Kitchen","Cleaning","Storage","Bathroom","Small Space","Other"].map(x=><option key={x}>{x}</option>)}</select></label><button className="primary" onClick={runDiscovery} disabled={discovering}><Sparkles size={16}/>{discovering ? "Searching and analyzing..." : "AI discover products"}</button></div>
          {discoveryError && <div className="notice"><CircleHelp size={17}/><span>{discoveryError}</span></div>}
          {lastDiscovery && <div className="footnote">{lastDiscovery}</div>}
          <ProductTable products={filtered} onSelect={setSelected}/>
          <div className="footnote">Scores are decision support, not sales predictions. Verify listing facts, product assets and affiliate eligibility before production.</div>
        </>}

        {view === "Production" && <ContentPlanner products={products} onProductionStart={id => updateStatus(id,"InProduction")} onProductionComplete={id => updateStatus(id,"Produced")}/>}
        {view === "Analytics" && <EmptyState icon={<TrendingUp/>} title="Performance intelligence" text="YouTube retention, engagement and affiliate outcomes will be tracked separately. The agent will use reliable samples to improve future product and creative choices." tag="CONNECT AFTER PUBLISHING"/>}
        {view === "Settings" && <EmptyState icon={<Settings2/>} title="Workspace settings" text="Local data is stored in this browser for this prototype. Secure credentials, schedules and media retention controls will be added with the desktop runtime." tag="LOCAL PROTOTYPE"/>}
      </div>
    </main>

    {showAdd && <div className="modal-backdrop" onMouseDown={e => {if(e.target === e.currentTarget) setShowAdd(false)}}><form className="modal" onSubmit={addProduct}>
      <div className="modal-head"><div><div className="eyebrow">PRODUCT INTAKE</div><h2>Add a product</h2></div><button type="button" className="icon-button" onClick={() => setShowAdd(false)}><X size={18}/></button></div>
      <div className="form-grid">
        <label className="wide">Product name<input required value={draft.name} onChange={e => setDraft({...draft,name:e.target.value})} placeholder="e.g. Compact under-sink organizer"/></label>
        <label>Amazon ASIN<input value={draft.asin} onChange={e => setDraft({...draft,asin:e.target.value.toUpperCase()})} placeholder="B0XXXXXXXXX"/></label>
        <label>Category<select value={draft.category} onChange={e => setDraft({...draft,category:e.target.value})}>{["Kitchen","Cleaning","Storage","Bathroom","Small Space","Other"].map(x=><option key={x}>{x}</option>)}</select></label>
        <label className="wide">Product listing URL<input type="url" value={draft.url} onChange={e => setDraft({...draft,url:e.target.value})} placeholder="https://www.amazon.com/dp/..."/></label>
        <label className="wide">Research notes<textarea value={draft.notes} onChange={e => setDraft({...draft,notes:e.target.value})} placeholder="Verified facts, source notes, potential video angle..."/></label>
      </div>
      <div className="score-editor"><div className="score-title"><b>Initial score</b><span>Rate each criterion from 1–5</span></div><div className="score-grid">{criteria.map(([key,label,weight])=><label key={key}>{label}<span>{weight} pts</span><select value={scores[key]} onChange={e=>setScores({...scores,[key]:Number(e.target.value)})}>{[1,2,3,4,5].map(n=><option value={n} key={n}>{n} / 5</option>)}</select></label>)}</div></div>
      <div className="modal-foot"><span>Weighted score <b>{Math.round(totalScore(scores))}/100</b></span><button className="primary" type="submit"><Plus size={16}/> Save candidate</button></div>
    </form></div>}

    {selectedProduct && <div className="drawer-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)setSelected(null)}}><aside className="drawer"><div className="drawer-head"><div><div className="eyebrow">PRODUCT DETAIL</div><h2>{selectedProduct.name}</h2></div><button className="icon-button" onClick={()=>setSelected(null)}><X size={18}/></button></div><div className="score-card"><span>PRODUCT SCORE</span><strong>{Math.round(totalScore(selectedProduct.scores))}<small>/100</small></strong><em>{scoreLabel(totalScore(selectedProduct.scores))} candidate</em></div><div className="detail-list"><Detail label="ASIN" value={selectedProduct.asin || "Not provided"}/><Detail label="Category" value={selectedProduct.category}/><Detail label="Status" value={selectedProduct.status}/><Detail label="Listing" value={selectedProduct.url || "Not provided"}/></div><div className="detail-notes"><b>Verification checklist</b><div className="verification-list">{(Object.keys(verificationLabels) as (keyof Verification)[]).map(key=><label key={key}><input type="checkbox" checked={!!selectedProduct.verification?.[key]} onChange={e=>updateVerification(selectedProduct.id,key,e.target.checked)}/><span>{verificationLabels[key]}</span></label>)}</div><div className="filter-result">{hardFilterIssues(selectedProduct).length ? <><b>Blocked from shortlist</b><ul>{hardFilterIssues(selectedProduct).map(issue=><li key={issue}>{issue}</li>)}</ul></> : <b>All hard filters passed. Ready for human review.</b>}</div></div><div className="detail-notes"><b>AI research review</b><p>{selectedProduct.aiReview?.summary || "No AI review yet. Run product discovery to generate evidence checks."}</p>{selectedProduct.aiReview?.evidence?.map((item, i) => <p key={i}>{item}</p>)}</div><div className="detail-notes"><b>Research notes</b><p>{selectedProduct.notes || "No research notes yet."}</p></div><div className="drawer-actions">{selectedProduct.url && <a className="secondary" href={selectedProduct.url} target="_blank" rel="noreferrer"><ExternalLink size={15}/> Open listing</a>}{selectedProduct.status !== "Shortlisted" && <button className="primary" disabled={hardFilterIssues(selectedProduct).length > 0} title={hardFilterIssues(selectedProduct).length ? "Complete verification checklist first" : "Shortlist product"} onClick={()=>{updateStatus(selectedProduct.id,"Shortlisted");setSelected(null)}}><Check size={16}/> Shortlist</button>}<button className="danger" onClick={()=>{persist(products.filter(p=>p.id!==selectedProduct.id));setSelected(null)}}><Trash2 size={15}/> Delete</button></div></aside></div>}
  </div>;
}

function Stat({icon,label,value,note}:{icon:React.ReactNode;label:string;value:string;note:string}) { return <div className="stat-card"><div className="stat-top"><span>{label}</span><i>{icon}</i></div><strong>{value}</strong><small>{note}</small></div>; }
function ProductTable({products,onSelect}:{products:ProductCandidate[];onSelect:(id:string)=>void}) {
  if (!products.length) return <div className="empty-table">No products yet. Add your first candidate to get started.</div>;
  return <div className="table-wrap"><table><thead><tr><th>PRODUCT</th><th>CATEGORY</th><th>ASIN</th><th>SCORE</th><th>STATUS</th><th/></tr></thead><tbody>{products.map(p=>{const score=Math.round(totalScore(p.scores));return <tr key={p.id} onClick={()=>onSelect(p.id)}><td><b>{p.name}</b><small>{p.notes || "No research notes"}</small></td><td>{p.category}</td><td className="mono">{p.asin || "—"}</td><td><span className="score-pill">{score}</span></td><td><span className={"status status-"+p.status.toLowerCase()}>{p.status}</span></td><td><ChevronDown size={15}/></td></tr>})}</tbody></table></div>;
}
function EmptyState({icon,title,text,tag}:{icon:React.ReactNode;title:string;text:string;tag:string}) { return <div className="empty-state"><div className="empty-icon">{icon}</div><div className="eyebrow">PICKSY WORKSPACE</div><h1>{title}</h1><p>{text}</p><span>{tag}</span></div>; }
function Detail({label,value}:{label:string;value:string}) { return <div><span>{label}</span><b>{value}</b></div>; }