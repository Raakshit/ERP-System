import { useEffect, useRef, useState } from "react";
import api from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card } from "@/components/ui/card";
import { Settings as SettingsIcon, Upload, Loader2, ImageIcon, Save } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/context/AuthContext";

const empty = {
  company_name: "", address: "", gst_number: "", email: "", phone: "",
  website: "", terms_and_conditions: "", default_gst_pct: 18, logo_path: "",
};

export default function Settings() {
  const { user } = useAuth();
  const canEdit = user?.role === "admin";
  const [form, setForm] = useState(empty);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef(null);

  const load = async () => {
    setLoading(true);
    try {
      const { data } = await api.get("/settings/company");
      setForm({ ...empty, ...data });
    } catch (e) {
      toast.error(e.response?.data?.detail || "Failed to load settings");
    } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);

  const save = async () => {
    setSaving(true);
    try {
      await api.put("/settings/company", {
        ...form,
        default_gst_pct: Number(form.default_gst_pct) || 18,
      });
      toast.success("Company settings saved");
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Save failed");
    } finally { setSaving(false); }
  };

  const uploadLogo = async (file) => {
    if (!file) return;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const { data } = await api.post("/settings/company/logo", fd, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      setForm((f) => ({ ...f, logo_path: data.path }));
      toast.success("Logo uploaded");
    } catch (e) {
      toast.error(e.response?.data?.detail || "Upload failed");
    } finally { setUploading(false); }
  };

  const logoUrl = form.logo_path
    ? `${api.defaults.baseURL}/files/${form.logo_path}?auth=${encodeURIComponent(localStorage.getItem("pf_token") || "")}`
    : "";

  return (
    <div data-testid="settings-page">
      <div className="px-6 lg:px-10 py-8 border-b border-slate-200 bg-white">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 flex items-center justify-center bg-slate-900 text-white">
            <SettingsIcon className="h-5 w-5" />
          </div>
          <div>
            <div className="mono text-[10px] uppercase tracking-[0.3em] text-slate-500">── Admin</div>
            <h1 className="display text-3xl lg:text-4xl font-black tracking-tighter text-slate-900">Company Settings</h1>
            <p className="text-sm text-slate-600 mt-1">Identity printed on Purchase Requisitions and vendor documents.</p>
          </div>
        </div>
      </div>

      <div className="p-6 lg:p-10 max-w-4xl">
        {loading ? (
          <div className="text-slate-500 mono text-xs uppercase tracking-widest"><Loader2 className="h-4 w-4 animate-spin inline mr-2" /> Loading…</div>
        ) : (
          <div className="space-y-6">
            {/* Identity */}
            <Card className="rounded-none border-slate-200 p-6">
              <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500 mb-4">── Company Identity</div>
              <div className="grid grid-cols-2 gap-4">
                <div className="col-span-2">
                  <Label className="mono text-[10px] uppercase tracking-widest">Company Name *</Label>
                  <Input data-testid="settings-name" value={form.company_name} onChange={(e) => setForm({ ...form, company_name: e.target.value })} className="mt-1 rounded-none" disabled={!canEdit} />
                </div>
                <div className="col-span-2">
                  <Label className="mono text-[10px] uppercase tracking-widest">Address</Label>
                  <Textarea data-testid="settings-address" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} className="mt-1 rounded-none" rows={3} disabled={!canEdit} placeholder="Plot 42, MIDC Phase 2, Pune 411019, India" />
                </div>
                <div>
                  <Label className="mono text-[10px] uppercase tracking-widest">GSTIN</Label>
                  <Input data-testid="settings-gst" value={form.gst_number} onChange={(e) => setForm({ ...form, gst_number: e.target.value })} className="mt-1 rounded-none mono uppercase" disabled={!canEdit} />
                </div>
                <div>
                  <Label className="mono text-[10px] uppercase tracking-widest">Default GST %</Label>
                  <Input type="number" min="0" step="any" data-testid="settings-gst-pct" value={form.default_gst_pct} onChange={(e) => setForm({ ...form, default_gst_pct: e.target.value })} className="mt-1 rounded-none mono" disabled={!canEdit} />
                </div>
                <div>
                  <Label className="mono text-[10px] uppercase tracking-widest">Email</Label>
                  <Input data-testid="settings-email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="mt-1 rounded-none" disabled={!canEdit} />
                </div>
                <div>
                  <Label className="mono text-[10px] uppercase tracking-widest">Phone</Label>
                  <Input data-testid="settings-phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="mt-1 rounded-none" disabled={!canEdit} />
                </div>
                <div className="col-span-2">
                  <Label className="mono text-[10px] uppercase tracking-widest">Website</Label>
                  <Input data-testid="settings-website" value={form.website} onChange={(e) => setForm({ ...form, website: e.target.value })} className="mt-1 rounded-none mono" disabled={!canEdit} placeholder="acmehw.in" />
                </div>
              </div>
            </Card>

            {/* Logo */}
            <Card className="rounded-none border-slate-200 p-6">
              <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500 mb-4">── Logo (printed on PR header)</div>
              <div className="flex items-center gap-6">
                <div className="w-40 h-28 border border-dashed border-slate-300 flex items-center justify-center bg-slate-50">
                  {form.logo_path ? (
                    <img src={logoUrl} alt="" className="max-h-full max-w-full object-contain" data-testid="settings-logo-preview" />
                  ) : (
                    <div className="text-slate-400 text-center">
                      <ImageIcon className="h-7 w-7 mx-auto" />
                      <div className="mono text-[10px] uppercase tracking-widest mt-1">No logo</div>
                    </div>
                  )}
                </div>
                <div className="space-y-2">
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/svg+xml"
                    className="hidden"
                    onChange={(e) => { uploadLogo(e.target.files?.[0]); e.target.value = ""; }}
                    data-testid="settings-logo-input"
                  />
                  <Button onClick={() => fileRef.current?.click()} disabled={!canEdit || uploading} variant="outline" className="rounded-none" data-testid="settings-logo-upload">
                    {uploading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Upload className="h-4 w-4 mr-2" />}
                    {form.logo_path ? "Replace Logo" : "Upload Logo"}
                  </Button>
                  {form.logo_path && (
                    <Button onClick={() => setForm({ ...form, logo_path: "" })} disabled={!canEdit} variant="ghost" size="sm" className="rounded-none text-slate-500 hover:text-red-600 block" data-testid="settings-logo-clear">
                      Remove
                    </Button>
                  )}
                  <div className="mono text-[10px] text-slate-400 max-w-xs">PNG/JPG/WEBP/SVG · Square or wide aspect · Max ~48px tall on print</div>
                </div>
              </div>
            </Card>

            {/* Terms */}
            <Card className="rounded-none border-slate-200 p-6">
              <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500 mb-4">── Default Terms &amp; Conditions</div>
              <Textarea
                data-testid="settings-terms"
                value={form.terms_and_conditions}
                onChange={(e) => setForm({ ...form, terms_and_conditions: e.target.value })}
                className="rounded-none mono text-xs"
                rows={6}
                disabled={!canEdit}
                placeholder="1. Goods once dispatched will not be taken back.&#10;2. Payment terms as per agreement.&#10;3. Subject to Pune jurisdiction."
              />
              <div className="mono text-[10px] text-slate-400 mt-2">These T&amp;C appear at the bottom of every printed PR.</div>
            </Card>

            <div className="flex justify-end">
              <Button onClick={save} disabled={!canEdit || saving} className="rounded-none bg-[#0052CC] hover:bg-[#0043A6] h-11 px-8" data-testid="settings-save">
                {saving ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Save className="h-4 w-4 mr-2" />}
                Save Settings
              </Button>
            </div>
            {!canEdit && (
              <div className="mono text-[10px] uppercase tracking-widest text-amber-700 bg-amber-50 border border-amber-200 px-3 py-2">Read-only · only admin can edit company settings</div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
