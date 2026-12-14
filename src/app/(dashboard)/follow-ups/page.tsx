"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { toast } from "sonner";
import { CalendarClock, CheckCircle2, Loader2, Plus, RefreshCw, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

type FollowUp = {
  id: string; contact_id: string; property_id?: string | null; kind: string; status: string; due_at: string; last_error?: string | null; generated_message?: string | null;
  contact?: { name?: string | null; phone?: string | null; lead_status?: string | null } | null;
  property?: { title?: string | null; area?: string | null } | null;
};
type SavedSearch = { id: string; contact_id: string; name?: string | null; location?: string | null; listing_type?: string | null; property_type?: string | null; min_price?: number | null; max_price?: number | null; bedrooms?: number | null; marketing_consent?: boolean; is_active?: boolean; contact?: { name?: string | null; phone?: string | null } | null };

function fmt(iso: string) { const d=new Date(iso); return Number.isNaN(d.getTime())?iso:d.toLocaleString(); }
function toLocal(iso: string){ const d=new Date(iso); if(Number.isNaN(d.getTime())) return ""; const p=(n:number)=>String(n).padStart(2,"0"); return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; }

export default function FollowUpsPage() {
  const [rows, setRows] = useState<FollowUp[]>([]);
  const [searches, setSearches] = useState<SavedSearch[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [createContactId, setCreateContactId] = useState("");
  const [contactQuery, setContactQuery] = useState("");
  const [contactOptions, setContactOptions] = useState<Array<{id:string;name?:string|null;phone?:string|null}>>([]);
  const [createDueAt, setCreateDueAt] = useState("");
  const [createKind, setCreateKind] = useState("manual");
  const [filter, setFilter] = useState("pending");
  const [showSavedSearch, setShowSavedSearch] = useState(false);
  const [ssContactId, setSsContactId] = useState("");
  const [ssLocation, setSsLocation] = useState("");
  const [ssListingType, setSsListingType] = useState("");
  const [ssBedrooms, setSsBedrooms] = useState("");
  const [ssMaxPrice, setSsMaxPrice] = useState("");
  const [ssConsent, setSsConsent] = useState(false);

  const [settings, setSettings] = useState<Record<string, unknown> | null>(null);
  const [lpContactId, setLpContactId] = useState('');
  const [lpStatus, setLpStatus] = useState('new');
  const [lpLocation, setLpLocation] = useState('');
  const [lpBudgetMax, setLpBudgetMax] = useState('');
  const [lpListingType, setLpListingType] = useState('');
  const [lpBedrooms, setLpBedrooms] = useState('');
  const [lpOptIn, setLpOptIn] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = filter === "all" ? "" : `?status=${encodeURIComponent(filter)}`;
      const [fuRes, ssRes] = await Promise.all([fetch(`/api/follow-ups${qs}`), fetch('/api/saved-searches')]);
      const fu = await fuRes.json(); const ss = await ssRes.json();
      if (!fuRes.ok) throw new Error(fu.error || 'Failed to load follow-ups');
      setRows(fu.followUps ?? []);
      setSearches(ss.savedSearches ?? []);
      const stRes = await fetch('/api/nurturing/settings');
      if (stRes.ok) { const st = await stRes.json(); setSettings((st.settings ?? null) as Record<string, unknown> | null); }
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to load');
    } finally { setLoading(false); }
  }, [filter]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    const q = contactQuery.trim();
    if (q.length < 2) { setContactOptions([]); return; }
    const t = setTimeout(async () => {
      const supabase = createClient();
      const { data } = await supabase.from('contacts').select('id,name,phone').or(`name.ilike.%${q}%,phone.ilike.%${q}%`).limit(8);
      setContactOptions((data ?? []) as Array<{id:string;name?:string|null;phone?:string|null}>);
    }, 250);
    return () => clearTimeout(t);
  }, [contactQuery]);

  async function action(id: string, actionName: 'complete'|'cancel'|'reschedule', due_at?: string) {
    setBusy(true);
    try {
      const res = await fetch(`/api/follow-ups/${id}`, { method:'PATCH', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ action: actionName, due_at }) });
      const json = await res.json(); if (!res.ok) throw new Error(json.error || 'Action failed');
      toast.success('Follow-up updated'); await load();
    } catch (e: unknown) { toast.error(e instanceof Error ? e.message : 'Action failed'); }
    finally { setBusy(false); }
  }

  async function create() {
    if (!createContactId || !createDueAt) { toast.error('Contact ID and due date are required'); return; }
    setBusy(true);
    try {
      const res = await fetch('/api/follow-ups', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ contact_id: createContactId, due_at: new Date(createDueAt).toISOString(), kind: createKind }) });
      const json = await res.json(); if (!res.ok) throw new Error(json.error || 'Failed to create');
      toast.success('Follow-up created'); setShowCreate(false); setCreateContactId(''); setCreateDueAt(''); await load();
    } catch (e: unknown) { toast.error(e instanceof Error ? e.message : 'Failed to create'); }
    finally { setBusy(false); }
  }

  const overdue = rows.filter(r => r.status === 'pending' && new Date(r.due_at).getTime() < Date.now()).length;
  const pending = rows.filter(r => r.status === 'pending').length;
  const sent = rows.filter(r => r.status === 'sent').length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Follow-ups & Nurturing</h1>
          <p className="mt-1 text-sm text-muted-foreground">Manage lead follow-ups, saved searches, and property match alerts.</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => void load()} disabled={loading}><RefreshCw className={`size-4 ${loading?'animate-spin':''}`} /> Refresh</Button>
          <Button variant="outline" onClick={() => setShowSavedSearch(true)}>Saved search</Button>
          <Button onClick={() => setShowCreate(true)}><Plus className="size-4" /> Create follow-up</Button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Card><CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">Pending</CardTitle></CardHeader><CardContent><div className="text-2xl font-bold">{pending}</div></CardContent></Card>
        <Card><CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">Overdue</CardTitle></CardHeader><CardContent><div className="text-2xl font-bold">{overdue}</div></CardContent></Card>
        <Card><CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">Sent</CardTitle></CardHeader><CardContent><div className="text-2xl font-bold">{sent}</div></CardContent></Card>
      </div>

      <div className="flex gap-2">
        <select value={filter} onChange={(e)=>setFilter(e.target.value)} className="h-10 rounded-md border border-input bg-background px-3 text-sm">
          <option value="pending">Pending</option>
          <option value="sent">Sent</option>
          <option value="completed">Completed</option>
          <option value="cancelled">Cancelled</option>
          <option value="failed">Failed</option>
          <option value="skipped">Skipped</option>
          <option value="all">All</option>
        </select>
      </div>

      {loading ? <div className="flex justify-center py-16 text-muted-foreground"><Loader2 className="size-6 animate-spin" /></div> : rows.length === 0 ? (
        <div className="rounded-xl border border-border/50 bg-card/60 py-16 text-center text-sm text-muted-foreground">No follow-ups found.</div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-border/50 bg-card/60">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/40 text-left text-muted-foreground"><tr><th className="px-4 py-3">Due</th><th className="px-4 py-3">Contact</th><th className="px-4 py-3">Kind</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Property / Message</th><th className="px-4 py-3">Actions</th></tr></thead>
              <tbody>
                {rows.map((r) => {
                  const isOverdue = r.status === 'pending' && new Date(r.due_at).getTime() < Date.now();
                  return (
                    <tr key={r.id} className="border-t border-border/40 align-top">
                      <td className="px-4 py-3 whitespace-nowrap"><div className="font-medium">{fmt(r.due_at)}</div>{isOverdue && <div className="text-xs text-rose-600">Overdue</div>}</td>
                      <td className="px-4 py-3"><div className="font-medium">{r.contact?.name || r.contact?.phone || r.contact_id}</div><div className="text-xs text-muted-foreground">{r.contact?.lead_status || ''}</div></td>
                      <td className="px-4 py-3">{r.kind}</td>
                      <td className="px-4 py-3"><Badge variant="outline">{r.status}</Badge></td>
                      <td className="px-4 py-3"><div className="font-medium">{r.property?.title || ''}</div><div className="text-xs text-muted-foreground line-clamp-2">{r.last_error || r.generated_message || ''}</div></td>
                      <td className="px-4 py-3"><div className="flex flex-wrap gap-2">
                        {r.status === 'pending' && <Button size="sm" variant="outline" disabled={busy} onClick={() => void action(r.id,'complete')}><CheckCircle2 className="size-4" />Complete</Button>}
                        {r.status === 'pending' && <Button size="sm" variant="outline" disabled={busy} onClick={() => { const v = prompt('New due date/time (YYYY-MM-DDTHH:MM)', toLocal(r.due_at)); if (v) void action(r.id,'reschedule', new Date(v).toISOString()); }}><CalendarClock className="size-4" />Reschedule</Button>}
                        {(r.status === 'pending' || r.status === 'failed') && <Button size="sm" variant="destructive" disabled={busy} onClick={() => void action(r.id,'cancel')}><XCircle className="size-4" />Cancel</Button>}
                      </div></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle className="text-base">Lead profile (quick update)</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <Input placeholder="Contact ID (UUID)" value={lpContactId} onChange={(e)=>setLpContactId(e.target.value)} />
            <div className="grid grid-cols-2 gap-2">
              <select value={lpStatus} onChange={(e)=>setLpStatus(e.target.value)} className="h-10 rounded-md border border-input bg-background px-3 text-sm">
                {['new','contacted','qualified','interested','viewing_scheduled','negotiating','converted','lost','inactive'].map(s=><option key={s} value={s}>{s}</option>)}
              </select>
              <select value={lpListingType} onChange={(e)=>setLpListingType(e.target.value)} className="h-10 rounded-md border border-input bg-background px-3 text-sm">
                <option value="">Any intent</option><option value="rent">Rent</option><option value="sale">Buy</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Input placeholder="Preferred location" value={lpLocation} onChange={(e)=>setLpLocation(e.target.value)} />
              <Input placeholder="Max budget" value={lpBudgetMax} onChange={(e)=>setLpBudgetMax(e.target.value)} />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Input placeholder="Bedrooms" value={lpBedrooms} onChange={(e)=>setLpBedrooms(e.target.value)} />
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={lpOptIn} onChange={(e)=>setLpOptIn(e.target.checked)} /> Marketing opt-in</label>
            </div>
            <Button disabled={busy} onClick={async ()=>{ if(!lpContactId){toast.error('Contact ID required');return;} setBusy(true); try { const res=await fetch('/api/contacts/lead-profile',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({contact_id:lpContactId,lead_status:lpStatus,preferred_location:lpLocation||null,preferred_listing_type:lpListingType||null,budget_max:lpBudgetMax?Number(lpBudgetMax):null,preferred_bedrooms:lpBedrooms?Number(lpBedrooms):null,marketing_opt_in:lpOptIn})}); const json=await res.json(); if(!res.ok) throw new Error(json.error||'Failed'); toast.success('Lead profile updated'); } catch(e:unknown){ toast.error(e instanceof Error?e.message:'Failed'); } finally { setBusy(false);} }}>Save lead profile</Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-base">Nurturing settings</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <div className="grid grid-cols-2 gap-2 text-sm">
              <label className="space-y-1"><span className="text-muted-foreground">Inactive days</span><Input type="number" value={String((settings?.inactive_days as number|undefined) ?? 14)} onChange={(e)=>setSettings((s)=>({... (s||{}), inactive_days:Number(e.target.value)}))} /></label>
              <label className="space-y-1"><span className="text-muted-foreground">New enquiry delay (hrs)</span><Input type="number" value={String((settings?.new_enquiry_delay_hours as number|undefined) ?? 2)} onChange={(e)=>setSettings((s)=>({... (s||{}), new_enquiry_delay_hours:Number(e.target.value)}))} /></label>
              <label className="space-y-1"><span className="text-muted-foreground">Interested delay (hrs)</span><Input type="number" value={String((settings?.interested_delay_hours as number|undefined) ?? 24)} onChange={(e)=>setSettings((s)=>({... (s||{}), interested_delay_hours:Number(e.target.value)}))} /></label>
              <label className="space-y-1"><span className="text-muted-foreground">Post-viewing delay (hrs)</span><Input type="number" value={String((settings?.post_viewing_delay_hours as number|undefined) ?? 2)} onChange={(e)=>setSettings((s)=>({... (s||{}), post_viewing_delay_hours:Number(e.target.value)}))} /></label>
              <label className="space-y-1"><span className="text-muted-foreground">Max/week/contact</span><Input type="number" value={String((settings?.max_followups_per_contact_per_week as number|undefined) ?? 2)} onChange={(e)=>setSettings((s)=>({... (s||{}), max_followups_per_contact_per_week:Number(e.target.value)}))} /></label>
              <label className="space-y-1"><span className="text-muted-foreground">Tone</span>
                <select value={String((settings?.tone as string|undefined) ?? 'professional')} onChange={(e)=>setSettings((s)=>({... (s||{}), tone:e.target.value}))} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm">
                  <option value="professional">professional</option><option value="friendly">friendly</option><option value="casual">casual</option>
                </select>
              </label>
            </div>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={((settings?.followups_enabled as boolean|undefined) ?? true)} onChange={(e)=>setSettings((s)=>({... (s||{}), followups_enabled:e.target.checked}))} /> Follow-ups enabled</label>
            <Button disabled={busy} onClick={async ()=>{ setBusy(true); try { const res=await fetch('/api/nurturing/settings',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(settings||{})}); const json=await res.json(); if(!res.ok) throw new Error(json.error||'Failed'); setSettings((json.settings ?? null) as Record<string, unknown> | null); toast.success('Settings saved'); } catch(e:unknown){ toast.error(e instanceof Error?e.message:'Failed'); } finally { setBusy(false);} }}>Save settings</Button>
          </CardContent>
        </Card>
      </div>

      <div className="space-y-3">
        <h2 className="text-lg font-semibold">Saved searches</h2>
        {searches.length === 0 ? <div className="text-sm text-muted-foreground">No saved searches yet.</div> : (
          <div className="overflow-hidden rounded-xl border border-border/50 bg-card/60">
            <table className="w-full text-sm"><thead className="bg-muted/40 text-left text-muted-foreground"><tr><th className="px-4 py-3">Contact</th><th className="px-4 py-3">Preferences</th><th className="px-4 py-3">Consent</th></tr></thead>
              <tbody>{searches.map((s) => (<tr key={s.id} className="border-t border-border/40"><td className="px-4 py-3">{s.contact?.name || s.contact?.phone || s.contact_id}</td><td className="px-4 py-3">{[s.listing_type, s.property_type, s.location, s.bedrooms ? `${s.bedrooms} bed` : null, s.max_price ? `<= ${s.max_price}` : null].filter(Boolean).join(' · ') || '—'}</td><td className="px-4 py-3">{s.marketing_consent ? 'Yes' : 'No'}</td></tr>))}</tbody>
            </table>
          </div>
        )}
      </div>

      <Dialog open={showCreate} onOpenChange={setShowCreate}>
        <DialogContent>
          <DialogHeader><DialogTitle>Create follow-up</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <Input placeholder="Search contact name or phone" value={contactQuery} onChange={(e)=>setContactQuery(e.target.value)} />
            {contactOptions.length > 0 && (
              <select value={createContactId} onChange={(e)=>setCreateContactId(e.target.value)} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm">
                <option value="">Select contact</option>
                {contactOptions.map((c)=>(<option key={c.id} value={c.id}>{c.name || c.phone || c.id}</option>))}
              </select>
            )}
            <Input placeholder="Contact ID (UUID)" value={createContactId} onChange={(e)=>setCreateContactId(e.target.value)} />
            <Input type="datetime-local" value={createDueAt} onChange={(e)=>setCreateDueAt(e.target.value)} />
            <select value={createKind} onChange={(e)=>setCreateKind(e.target.value)} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm">
              <option value="manual">manual</option><option value="new_enquiry">new_enquiry</option><option value="interested">interested</option><option value="after_viewing">after_viewing</option><option value="inactive">inactive</option><option value="property_match">property_match</option>
            </select>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={()=>setShowCreate(false)}>Cancel</Button>
            <Button disabled={busy} onClick={() => void create()}>{busy ? <Loader2 className="size-4 animate-spin" /> : null}Create</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showSavedSearch} onOpenChange={setShowSavedSearch}>
        <DialogContent>
          <DialogHeader><DialogTitle>Create saved search</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <Input placeholder="Contact ID (UUID)" value={ssContactId} onChange={(e)=>setSsContactId(e.target.value)} />
            <Input placeholder="Location (area)" value={ssLocation} onChange={(e)=>setSsLocation(e.target.value)} />
            <select value={ssListingType} onChange={(e)=>setSsListingType(e.target.value)} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm">
              <option value="">Any listing type</option><option value="rent">Rent</option><option value="sale">Sale</option>
            </select>
            <Input placeholder="Min bedrooms" value={ssBedrooms} onChange={(e)=>setSsBedrooms(e.target.value)} />
            <Input placeholder="Max price" value={ssMaxPrice} onChange={(e)=>setSsMaxPrice(e.target.value)} />
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={ssConsent} onChange={(e)=>setSsConsent(e.target.checked)} /> Customer has marketing consent</label>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={()=>setShowSavedSearch(false)}>Cancel</Button>
            <Button disabled={busy} onClick={async ()=>{ if(!ssContactId){toast.error('Contact ID required');return;} setBusy(true); try { const res=await fetch('/api/saved-searches',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({contact_id:ssContactId,location:ssLocation||undefined,listing_type:ssListingType||undefined,bedrooms:ssBedrooms?Number(ssBedrooms):undefined,max_price:ssMaxPrice?Number(ssMaxPrice):undefined,marketing_consent:ssConsent})}); const json=await res.json(); if(!res.ok) throw new Error(json.error||'Failed'); toast.success('Saved search created'); setShowSavedSearch(false); await load(); } catch(e:unknown){ toast.error(e instanceof Error?e.message:'Failed'); } finally { setBusy(false);} }}>Create</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
