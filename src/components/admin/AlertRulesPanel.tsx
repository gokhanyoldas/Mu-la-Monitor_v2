import { useState, useEffect } from "react";
import { Bell, BellOff, Plus, Edit2, Trash2, ToggleLeft, ToggleRight, Loader2, Save, X, AlertTriangle, CheckCircle2, RefreshCw } from "lucide-react";
import { useTranslation } from "@/hooks/useTranslation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

interface AlertRule {
  id: string;
  name: string;
  description: string;
  metric: string;
  condition: "gt" | "lt" | "eq" | "gte" | "lte" | "change_gt" | "change_lt";
  threshold: number;
  severity: "info" | "warning" | "critical";
  enabled: boolean;
  cooldown_minutes: number;
  districts: string[]; // empty = all
  categories: string[]; // empty = all
  created_at: string;
  updated_at: string;
  last_triggered: string | null;
  trigger_count: number;
}

const DEFAULT_RULES: AlertRule[] = [
  {
    id: "rule-1",
    name: "Kritik Trafik Yoğunluğu",
    description: "İlçe trafik yoğunluğu %80'i geçtiğinde",
    metric: "traffic_density",
    condition: "gt",
    threshold: 80,
    severity: "critical",
    enabled: true,
    cooldown_minutes: 15,
    districts: [],
    categories: [],
    created_at: "2024-01-15T10:00:00Z",
    updated_at: "2024-01-15T10:00:00Z",
    last_triggered: null,
    trigger_count: 0,
  },
  {
    id: "rule-2",
    name: "Hava Kalitesi Uyarısı",
    description: "AQI 150'yi geçtiğinde (Sağlıksız)",
    metric: "air_quality_index",
    condition: "gt",
    threshold: 150,
    severity: "warning",
    enabled: true,
    cooldown_minutes: 30,
    districts: [],
    categories: [],
    created_at: "2024-01-15T10:00:00Z",
    updated_at: "2024-01-15T10:00:00Z",
    last_triggered: null,
    trigger_count: 0,
  },
  {
    id: "rule-3",
    name: "Baraj Doluluk Kritik Seviye",
    description: "Herhangi bir baraj %90 dolulukta",
    metric: "dam_occupancy",
    condition: "gt",
    threshold: 90,
    severity: "critical",
    enabled: true,
    cooldown_minutes: 60,
    districts: [],
    categories: [],
    created_at: "2024-01-15T10:00:00Z",
    updated_at: "2024-01-15T10:00:00Z",
    last_triggered: null,
    trigger_count: 0,
  },
  {
    id: "rule-4",
    name: "Sosyal Medya Anomali Artışı",
    description: "Saatlik mention sayısı %200 artarsa",
    metric: "social_mentions_hourly",
    condition: "change_gt",
    threshold: 200,
    severity: "warning",
    enabled: true,
    cooldown_minutes: 30,
    districts: [],
    categories: [],
    created_at: "2024-01-15T10:00:00Z",
    updated_at: "2024-01-15T10:00:00Z",
    last_triggered: null,
    trigger_count: 0,
  },
  {
    id: "rule-5",
    name: "Deprem Uyarısı",
    description: "Muğla çevresinde M4.0+ deprem",
    metric: "earthquake_magnitude",
    condition: "gte",
    threshold: 4.0,
    severity: "critical",
    enabled: true,
    cooldown_minutes: 10,
    districts: [],
    categories: [],
    created_at: "2024-01-15T10:00:00Z",
    updated_at: "2024-01-15T10:00:00Z",
    last_triggered: null,
    trigger_count: 0,
  },
  {
    id: "rule-6",
    name: "Otel Doluluk Düşüşü",
    description: "Bölgesel otel doluluk %30'un altına düşerse",
    metric: "hotel_occupancy",
    condition: "lt",
    threshold: 30,
    severity: "info",
    enabled: false,
    cooldown_minutes: 1440,
    districts: ["bodrum", "fethiye", "marmaris", "datca"],
    categories: [],
    created_at: "2024-01-15T10:00:00Z",
    updated_at: "2024-01-15T10:00:00Z",
    last_triggered: null,
    trigger_count: 0,
  },
];

export function AlertRulesPanel() {
  const { lang, t } = useTranslation();
  const [rules, setRules] = useState<AlertRule[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editingRule, setEditingRule] = useState<AlertRule | null>(null);
  const [saving, setSaving] = useState(false);

  const formState = {
    name: "",
    description: "",
    metric: "traffic_density",
    condition: "gt" as AlertRule["condition"],
    threshold: 0,
    severity: "warning" as AlertRule["severity"],
    enabled: true,
    cooldown_minutes: 30,
    districts: [] as string[],
    categories: [] as string[],
  };

  const metrics = [
    { value: "traffic_density", label: t("Trafik Yoğunluğu (%)") },
    { value: "air_quality_index", label: t("AQI") },
    { value: "dam_occupancy", label: t("Baraj Doluluk (%)") },
    { value: "social_mentions_hourly", label: t("Saatlik Sosyal Mention") },
    { value: "earthquake_magnitude", label: t("Deprem Büyüklüğü (M)") },
    { value: "hotel_occupancy", label: t("Otel Doluluk (%)") },
    { value: "social_sentiment_negative", label: t("Olumsuz Duygu Oranı (%)") },
  ];

  const conditions = [
    { value: "gt", label: t("Büyüktür (>") },
    { value: "gte", label: t("Büyük Eşittir (≥)") },
    { value: "lt", label: t("Küçüktür (<)") },
    { value: "lte", label: t("Küçük Eşittir (≤)") },
    { value: "change_gt", label: t("Yüzde Artış (>%)") },
    { value: "change_lt", label: t("Yüzde Azalış (<%)") },
  ];

  const severities = [
    { value: "info", label: t("Bilgi"), color: "bg-blue-500/10 text-blue-500 border-blue-500/20" },
    { value: "warning", label: t("Uyarı"), color: "bg-warning/10 text-warning border-warning/20" },
    { value: "critical", label: t("Kritik"), color: "bg-destructive/10 text-destructive border-destructive/20" },
  ];

  const allDistricts = [
    "bodrum", "datca", "fethiye", "marmaris", "milas", "mentese",
    "dalaman", "ortaca", "koycegiz", "yatagan", "ula", "seydikemer", "kavaklidere"
  ];

  const loadRules = async () => {
    setLoading(true);
    try {
      // In production, this would load from alert_rules table via Edge Function
      // For now, use defaults
      await new Promise((resolve) => setTimeout(resolve, 300));
      setRules(DEFAULT_RULES);
    } catch {
      setRules(DEFAULT_RULES);
    } finally {
      setLoading(false);
    }
  };

  const saveRule = async () => {
    if (!formState.name.trim() || formState.threshold === 0) return;

    setSaving(true);
    try {
      await new Promise((resolve) => setTimeout(resolve, 300));

      if (editingRule) {
        setRules((prev) => prev.map((r) => (r.id === editingRule.id ? { ...r, ...formState, updated_at: new Date().toISOString() } : r)));
      } else {
        const newRule: AlertRule = {
          ...formState,
          id: `rule-${Date.now()}`,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          last_triggered: null,
          trigger_count: 0,
        };
        setRules((prev) => [newRule, ...prev]);
      }
      resetForm();
    } catch (error) {
      console.error("Save rule error:", error);
    } finally {
      setSaving(false);
    }
  };

  const deleteRule = async (id: string) => {
    try {
      await new Promise((resolve) => setTimeout(resolve, 300));
      setRules((prev) => prev.filter((r) => r.id !== id));
    } catch (error) {
      console.error("Delete rule error:", error);
    }
  };

  const toggleRule = async (rule: AlertRule) => {
    try {
      await new Promise((resolve) => setTimeout(resolve, 300));
      setRules((prev) => prev.map((r) => (r.id === rule.id ? { ...r, enabled: !r.enabled, updated_at: new Date().toISOString() } : r)));
    } catch (error) {
      console.error("Toggle rule error:", error);
    }
  };

  const resetForm = () => {
    setFormState({
      name: "",
      description: "",
      metric: "traffic_density",
      condition: "gt",
      threshold: 0,
      severity: "warning",
      enabled: true,
      cooldown_minutes: 30,
      districts: [],
      categories: [],
    });
    setEditingRule(null);
    setShowForm(false);
  };

  const startEdit = (rule: AlertRule) => {
    setEditingRule(rule);
    setFormState({
      name: rule.name,
      description: rule.description,
      metric: rule.metric,
      condition: rule.condition,
      threshold: rule.threshold,
      severity: rule.severity,
      enabled: rule.enabled,
      cooldown_minutes: rule.cooldown_minutes,
      districts: rule.districts,
      categories: rule.categories,
    });
    setShowForm(true);
  };

  const setFormState = (state: typeof formState) => {
    Object.assign(formState, state);
  };

  useEffect(() => {
    loadRules();
  }, []);

  if (loading) {
    return <div className="h-80 animate-pulse bg-muted/40 rounded-lg" />;
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-mono font-semibold text-muted-foreground uppercase tracking-wider">
          {t("Uyarı Kuralları")}
        </h3>
        <Button onClick={() => { resetForm(); setShowForm(true); }} className="gap-1.5 text-[9px] font-mono" size="sm">
          <Plus className="w-3.5 h-3.5" />
          {t("Yeni Kural")}
        </Button>
      </div>

      {showForm && (
        <div className="rounded-lg border border-primary/30 bg-primary/5 p-4 space-y-3 animate-slide-down">
          <div className="flex items-center justify-between mb-2">
            <h4 className="text-xs font-mono font-semibold text-primary">
              {editingRule ? t("Kuralı Düzenle") : t("Yeni Uyarı Kuralı Oluştur")}
            </h4>
            <Button variant="ghost" size="sm" onClick={resetForm} className="p-1">
              <X className="w-3.5 h-3.5" />
            </Button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-[9px] font-mono text-muted-foreground block mb-1">{t("Kural Adı")} *</label>
              <Input
                value={formState.name}
                onChange={(e) => (formState.name = e.target.value)}
                placeholder={t("Örn: Kritik Trafik Yoğunluğu")}
                className="text-[10px] font-mono"
              />
            </div>
            <div>
              <label className="text-[9px] font-mono text-muted-foreground block mb-1">{t("Açıklama")}</label>
              <Input
                value={formState.description}
                onChange={(e) => (formState.description = e.target.value)}
                placeholder={t("Kuralın ne yaptığını açıklayın")}
                className="text-[10px] font-mono"
              />
            </div>
            <div>
              <label className="text-[9px] font-mono text-muted-foreground block mb-1">{t("Metrik")} *</label>
              <Select value={formState.metric} onValueChange={(v) => (formState.metric = v as typeof formState.metric)}>
                <SelectTrigger className="text-[9px] font-mono h-8">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {metrics.map((m) => (
                    <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <label className="text-[9px] font-mono text-muted-foreground block mb-1">{t("Koşul")} *</label>
              <Select value={formState.condition} onValueChange={(v) => (formState.condition = v as typeof formState.condition)}>
                <SelectTrigger className="text-[9px] font-mono h-8">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {conditions.map((c) => (
                    <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <label className="text-[9px] font-mono text-muted-foreground block mb-1">{t("Eşik Değeri")} *</label>
              <Input
                type="number"
                step="0.1"
                value={formState.threshold}
                onChange={(e) => (formState.threshold = parseFloat(e.target.value) || 0)}
                className="text-[10px] font-mono"
              />
            </div>
            <div>
              <label className="text-[9px] font-mono text-muted-foreground block mb-1">{t("Şiddet")} *</label>
              <Select value={formState.severity} onValueChange={(v) => (formState.severity = v as typeof formState.severity)}>
                <SelectTrigger className="text-[9px] font-mono h-8">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {severities.map((s) => (
                    <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <label className="text-[9px] font-mono text-muted-foreground block mb-1">{t("Bekleme Süresi (dk)")}</label>
              <Input
                type="number"
                value={formState.cooldown_minutes}
                onChange={(e) => (formState.cooldown_minutes = parseInt(e.target.value) || 30)}
                className="text-[10px] font-mono"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="text-[9px] font-mono text-muted-foreground block mb-1">{t("İlçeler (boş = tüm ilçeler)")}</label>
              <div className="flex flex-wrap gap-1.5">
                {allDistricts.map((d) => (
                  <label key={d} className="flex items-center gap-1 text-[8px] font-mono cursor-pointer">
                    <input
                      type="checkbox"
                      checked={formState.districts.includes(d)}
                      onChange={(e) => {
                        if (e.target.checked) formState.districts.push(d);
                        else formState.districts = formState.districts.filter((x) => x !== d);
                      }}
                      className="w-3 h-3 rounded border-border text-primary focus:ring-primary"
                    />
                    {d.charAt(0).toUpperCase() + d.slice(1)}
                  </label>
                ))}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 pt-2 border-t border-border/30">
            <label className="flex items-center gap-1.5 text-[9px] font-mono cursor-pointer">
              <input
                type="checkbox"
                checked={formState.enabled}
                onChange={(e) => (formState.enabled = e.target.checked)}
                className="w-3 h-3 rounded border-border text-primary focus:ring-primary"
              />
              {t("Aktif")}
            </label>
            <div className="ml-auto flex gap-2">
              <Button variant="outline" size="sm" onClick={resetForm} className="text-[9px] font-mono">
                {t("İptal")}
              </Button>
              <Button onClick={saveRule} disabled={saving} className="gap-1.5 text-[9px] font-mono" size="sm">
                {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                {editingRule ? t("Güncelle") : t("Oluştur")}
              </Button>
            </div>
          </div>
        </div>
      )}

      {rules.length === 0 ? (
        <div className="text-center py-12 border border-dashed border-border/40 rounded-lg">
          <BellOff className="w-12 h-12 text-muted-foreground/30 mx-auto mb-3" />
          <p className="text-sm font-mono text-muted-foreground">{t("Henüz uyarı kuralı tanımlanmamış")}</p>
        </div>
      ) : (
        <div className="rounded-lg border border-border/50 overflow-hidden">
          <div className="grid grid-cols-[1fr_80px_80px_80px_100px_80px_100px_100px] gap-0 px-3 py-2 text-[8px] font-mono text-muted-foreground uppercase border-b border-border/30">
            <span>{t("Kural")}</span>
            <span>{t("Metrik")}</span>
            <span>{t("Koşul")}</span>
            <span>{t("Eşik")}</span>
            <span>{t("Şiddet")}</span>
            <span>{t("Bekleme")}</span>
            <span>{t("Tetikleme")}</span>
            <span>{t("İşlemler")}</span>
          </div>
          <div className="divide-y divide-border/30">
            {rules.map((rule, index) => (
              <div key={rule.id} className="grid grid-cols-[1fr_80px_80px_80px_100px_80px_100px_100px] gap-0 px-3 py-2.5 items-center hover:bg-muted/30 transition-colors">
                <div className="flex items-center gap-2 min-w-0">
                  <span className={`text-[9px] font-mono px-1.5 py-0.5 rounded ${rule.enabled ? "bg-success/10 text-success border border-success/20" : "bg-muted/10 text-muted-foreground border border-border/20"}`}>
                    {rule.enabled ? <ToggleRight className="w-3.5 h-3.5" /> : <ToggleLeft className="w-3.5 h-3.5" />}
                  </span>
                  <div className="min-w-0">
                    <p className="text-[10px] font-mono text-foreground truncate">{rule.name}</p>
                    <p className="text-[8px] font-mono text-muted-foreground/60 truncate">{rule.description}</p>
                  </div>
                </div>
                <span className="text-[9px] font-mono text-muted-foreground truncate">
                  {metrics.find((m) => m.value === rule.metric)?.label ?? rule.metric}
                </span>
                <span className="text-[9px] font-mono text-muted-foreground text-center">
                  {conditions.find((c) => c.value === rule.condition)?.label ?? rule.condition}
                </span>
                <span className="text-[9px] font-mono tabular-nums text-foreground">{rule.threshold}</span>
                <span className={`text-[8px] font-mono px-1.5 py-0.5 rounded ${severities.find((s) => s.value === rule.severity)?.color ?? ""}`}>
                  {severities.find((s) => s.value === rule.severity)?.label ?? rule.severity}
                </span>
                <span className="text-[9px] font-mono text-muted-foreground tabular-nums text-center">{rule.cooldown_minutes}dk</span>
                <span className="text-[8px] font-mono text-muted-foreground tabular-nums text-center">
                  {rule.trigger_count} {rule.last_triggered ? `· ${new Date(rule.last_triggered).toLocaleDateString(lang === "en" ? "en-US" : "tr-TR")}` : ""}
                </span>
                <div className="flex items-center justify-end gap-1">
                  <Button variant="ghost" size="sm" onClick={() => toggleRule(rule)} className="p-1.5 text-[9px] font-mono" title={rule.enabled ? t("Devre Dışı Bırak") : t("Etkinleştir")}>
                    {rule.enabled ? <BellOff className="w-3.5 h-3.5" /> : <Bell className="w-3.5 h-3.5" />}
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => startEdit(rule)} className="p-1.5" title={t("Düzenle")}>
                    <Edit2 className="w-3.5 h-3.5" />
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => deleteRule(rule.id)} className="p-1.5 text-destructive hover:bg-destructive/10" title={t("Sil")}>
                    <Trash2 className="w-3.5 h-3.5" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}