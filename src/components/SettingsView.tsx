import { useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Plus,
  RefreshCw,
  Trash2,
  ShieldCheck,
  Upload,
  Download,
  RotateCcw,
  FileText,
  CheckCircle2,
  AlertCircle,
  Loader2,
} from 'lucide-react';
import type {
  BufferProfile,
  Channel,
  PlaylistSource,
  ProxySettings,
  SourceKind,
  UserAgentPreset,
} from '../../shared/types.ts';
import { exportChannelsToM3u } from '../lib/storage.ts';

interface SettingsViewProps {
  sources: PlaylistSource[];
  channels: Channel[];
  proxySettings: ProxySettings;
  isLoadingPlaylists: boolean;
  isLoadingEpg: boolean;
  onAddSource: (source: PlaylistSource) => Promise<void>;
  onImportRawM3u: (name: string, content: string) => Promise<number>;
  onToggleSource: (id: string) => void;
  onDeleteSource: (id: string) => void;
  onRefreshSource: (source: PlaylistSource) => Promise<void>;
  onRefreshAll: () => void;
  onUpdateProxySettings: (next: ProxySettings) => void;
  onClearServerCache: () => Promise<void>;
  onResetDefaults: () => void;
}

export function SettingsView({
  sources,
  channels,
  proxySettings,
  isLoadingPlaylists,
  isLoadingEpg,
  onAddSource,
  onImportRawM3u,
  onToggleSource,
  onDeleteSource,
  onRefreshSource,
  onRefreshAll,
  onUpdateProxySettings,
  onClearServerCache,
  onResetDefaults,
}: SettingsViewProps) {
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [kind, setKind] = useState<SourceKind>('m3u');
  const [regionLabel, setRegionLabel] = useState('Personnalisée');
  const [rawText, setRawText] = useState('');
  const [rawName, setRawName] = useState('');
  const [addMode, setAddMode] = useState<'url' | 'paste'>('url');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [refreshingId, setRefreshingId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const m3uSources = sources.filter((s) => s.kind === 'm3u');
  const epgSources = sources.filter((s) => s.kind === 'epg');

  const handleSubmitUrl = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const trimmedUrl = url.trim();
    if (!trimmedUrl.startsWith('http://') && !trimmedUrl.startsWith('https://')) {
      setFeedback({
        type: 'err',
        text: 'Veuillez saisir une URL valide commençant par http:// ou https://',
      });
      return;
    }

    setSubmitting(true);
    try {
      const newSource: PlaylistSource = {
        id: `custom_${Date.now()}`,
        name: name.trim() || (kind === 'epg' ? 'Guide EPG personnalisé' : 'Playlist personnalisée'),
        url: trimmedUrl,
        kind,
        regionLabel: regionLabel.trim() || 'Personnalisée',
        enabled: true,
        isDefault: false,
      };
      await onAddSource(newSource);
      setName('');
      setUrl('');
      setFeedback({
        type: 'ok',
        text: `Source « ${newSource.name} » ajoutée et synchronisée avec succès.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erreur lors de l’ajout de la source.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitPaste = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (!rawText.trim()) {
      setFeedback({ type: 'err', text: 'Collez un contenu M3U ou M3U8 valide.' });
      return;
    }
    setSubmitting(true);
    try {
      const count = await onImportRawM3u(rawName.trim() || 'Playlist importée', rawText);
      setRawText('');
      setRawName('');
      setFeedback({
        type: 'ok',
        text: `${count.toLocaleString('fr-FR')} chaînes ajoutées depuis votre playlist.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Impossible d’importer ce texte M3U.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleFileUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFeedback(null);
    setSubmitting(true);
    try {
      const text = await file.text();
      const cleanName = file.name.replace(/\.(m3u8?|txt)$/i, '');
      const count = await onImportRawM3u(cleanName || 'Fichier M3U', text);
      setFeedback({
        type: 'ok',
        text: `${count.toLocaleString('fr-FR')} chaînes importées depuis « ${file.name} ».`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erreur lors de la lecture du fichier.',
      });
    } finally {
      setSubmitting(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleSingleRefresh = async (src: PlaylistSource) => {
    setRefreshingId(src.id);
    try {
      await onRefreshSource(src);
    } finally {
      setRefreshingId(null);
    }
  };

  const handleClearCacheClick = async () => {
    await onClearServerCache();
    setFeedback({ type: 'ok', text: 'Cache du proxy et des playlists vidé.' });
  };

  return (
    <div className="flex-1 overflow-y-auto bg-[#090C10]">
      <div className="max-w-6xl mx-auto px-5 sm:px-8 py-8 space-y-10">
        {/* Page Header */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-white/8">
          <div>
            <h1 className="text-2xl font-semibold text-white">Sources & Paramètres</h1>
            <p className="text-sm text-slate-400 mt-1">
              Gérez vos 11 URL officielles M3U/EPG, ajoutez vos propres playlists M3U/M3U8 et optimisez le proxy anti-coupure.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onRefreshAll}
              disabled={isLoadingPlaylists || isLoadingEpg}
              className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-semibold text-xs flex items-center gap-2 whitespace-nowrap cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isLoadingPlaylists || isLoadingEpg ? 'animate-spin' : ''}`}
              />
              Tout synchroniser
            </button>
            <button
              type="button"
              onClick={() => exportChannelsToM3u(channels, 'iptv-sunugal-pro-complet.m3u')}
              disabled={channels.length === 0}
              className="px-3.5 py-2 rounded-lg bg-white/8 hover:bg-white/12 disabled:opacity-40 border border-white/10 text-xs font-medium text-white flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Exporter (.m3u)
            </button>
          </div>
        </div>

        {/* Add new playlist / EPG section */}
        <section className="rounded-xl bg-[#0E131B] border border-white/8 p-5 sm:p-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5">
            <div>
              <h2 className="text-base font-semibold text-white">
                Ajouter une playlist M3U / M3U8 ou un guide EPG
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Toutes vos sources personnalisées sont sauvegardées automatiquement dans votre navigateur.
              </p>
            </div>
            <div className="flex items-center gap-1 bg-[#141A23] p-1 rounded-lg self-start">
              <button
                type="button"
                onClick={() => setAddMode('url')}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  addMode === 'url'
                    ? 'bg-white text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Par URL
              </button>
              <button
                type="button"
                onClick={() => setAddMode('paste')}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  addMode === 'paste'
                    ? 'bg-white text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Coller M3U
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="px-3 py-1 text-xs font-medium rounded-md text-emerald-300 hover:bg-emerald-500/15 transition-colors flex items-center gap-1 cursor-pointer"
              >
                <Upload className="w-3 h-3" />
                Fichier
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".m3u,.m3u8,.txt"
                onChange={handleFileUpload}
                className="hidden"
              />
            </div>
          </div>

          {addMode === 'url' ? (
            <form onSubmit={handleSubmitUrl} className="grid grid-cols-1 md:grid-cols-12 gap-3">
              <div className="md:col-span-3">
                <label className="block text-xs text-slate-400 mb-1">Nom de la source</label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Ex : Sénégal TV HD"
                  className="w-full rounded-lg bg-[#141A23] border border-white/10 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
                />
              </div>
              <div className="md:col-span-5">
                <label className="block text-xs text-slate-400 mb-1">URL (.m3u, .m3u8, .xml.gz)</label>
                <input
                  type="url"
                  required
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="https://exemple.com/playlist.m3u8"
                  className="w-full rounded-lg bg-[#141A23] border border-white/10 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400 font-mono"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-xs text-slate-400 mb-1">Type</label>
                <select
                  value={kind}
                  onChange={(e) => setKind(e.target.value as SourceKind)}
                  className="w-full rounded-lg bg-[#141A23] border border-white/10 px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-400"
                >
                  <option value="m3u">Playlist TV</option>
                  <option value="epg">Guide EPG</option>
                </select>
              </div>
              <div className="md:col-span-2 flex items-end">
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2 px-4 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-semibold text-sm flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  {submitting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Plus className="w-4 h-4" />
                  )}
                  Enregistrer
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleSubmitPaste} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Nom de la playlist</label>
                  <input
                    type="text"
                    value={rawName}
                    onChange={(e) => setRawName(e.target.value)}
                    placeholder="Ex : Sélection Dakar Sport"
                    className="w-full rounded-lg bg-[#141A23] border border-white/10 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Région / Catégorie</label>
                  <input
                    type="text"
                    value={regionLabel}
                    onChange={(e) => setRegionLabel(e.target.value)}
                    placeholder="Sénégal / Sport"
                    className="w-full rounded-lg bg-[#141A23] border border-white/10 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
                  />
                </div>
              </div>
              <textarea
                rows={4}
                value={rawText}
                onChange={(e) => setRawText(e.target.value)}
                placeholder="#EXTM3U&#10;#EXTINF:-1 group-title=&quot;Sport&quot;,Ma Chaîne&#10;https://exemple.com/flux.m3u8"
                className="w-full rounded-lg bg-[#141A23] border border-white/10 px-3 py-2 text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
              />
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-semibold text-sm flex items-center gap-2 cursor-pointer"
              >
                <FileText className="w-4 h-4" />
                Importer les chaînes
              </button>
            </form>
          )}

          {feedback && (
            <div
              className={`mt-4 flex items-center gap-2 text-xs px-3 py-2 rounded-lg border ${
                feedback.type === 'ok'
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                  : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
              }`}
            >
              {feedback.type === 'ok' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0" />
              )}
              <span>{feedback.text}</span>
            </div>
          )}
        </section>

        {/* Proxy Anti-Coupure & Network Boost settings */}
        <section className="rounded-xl bg-[#0E131B] border border-white/8 p-5 sm:p-6 space-y-6">
          <div className="flex items-start gap-3">
            <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-base font-semibold text-white">
                Proxy Anti-Coupure & Boost Connexion
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Relais serveur persistant (HTTP Keep-Alive) avec réécriture HLS automatique, élimination des blocages CORS et tampon adaptatif.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-2 border-t border-white/8">
            <div className="space-y-4">
              <label className="flex items-start justify-between gap-4 cursor-pointer">
                <div>
                  <p className="text-sm font-medium text-white">
                    Proxy Turbo activé automatiquement
                  </p>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Fait transiter les flux .m3u8 et segments vidéo via le proxy optimisé pour réduire les coupures.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={proxySettings.autoProxy}
                  onChange={(e) =>
                    onUpdateProxySettings({ ...proxySettings, autoProxy: e.target.checked })
                  }
                  className="mt-1 w-4 h-4 accent-emerald-500 cursor-pointer"
                />
              </label>

              <label className="flex items-start justify-between gap-4 cursor-pointer">
                <div>
                  <p className="text-sm font-medium text-white">
                    Bascule automatique Direct ↔ Proxy
                  </p>
                  <p className="text-xs text-slate-400 mt-0.5">
                    En cas d’échec réseau, essaie automatiquement l’autre itinéraire avant d’afficher une erreur.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={proxySettings.autoFailover}
                  onChange={(e) =>
                    onUpdateProxySettings({ ...proxySettings, autoFailover: e.target.checked })
                  }
                  className="mt-1 w-4 h-4 accent-emerald-500 cursor-pointer"
                />
              </label>
            </div>

            <div className="space-y-4">
              <div>
                <p className="text-xs font-medium text-slate-300 mb-2">
                  Profil de tampon anti-coupure
                </p>
                <div className="grid grid-cols-3 gap-1.5 bg-[#141A23] p-1 rounded-lg">
                  {(
                    [
                      ['standard', 'Standard (15s)'],
                      ['balanced', 'Équilibré (30s)'],
                      ['turbo', 'Max (60s)'],
                    ] as Array<[BufferProfile, string]>
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() =>
                        onUpdateProxySettings({ ...proxySettings, bufferProfile: val })
                      }
                      className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                        proxySettings.bufferProfile === val
                          ? 'bg-emerald-500 text-slate-950'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    Signature User-Agent
                  </label>
                  <select
                    value={proxySettings.userAgentPreset}
                    onChange={(e) =>
                      onUpdateProxySettings({
                        ...proxySettings,
                        userAgentPreset: e.target.value as UserAgentPreset,
                      })
                    }
                    className="w-full rounded-lg bg-[#141A23] border border-white/10 px-3 py-1.5 text-sm text-white focus:outline-none focus:border-emerald-400"
                  >
                    <option value="vlc">VLC Media Player</option>
                    <option value="smarttv">Smart TV Tizen</option>
                    <option value="browser">Navigateur Chrome</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    Reconnexions auto
                  </label>
                  <select
                    value={proxySettings.maxRetries}
                    onChange={(e) =>
                      onUpdateProxySettings({
                        ...proxySettings,
                        maxRetries: Number(e.target.value),
                      })
                    }
                    className="w-full rounded-lg bg-[#141A23] border border-white/10 px-3 py-1.5 text-sm text-white focus:outline-none focus:border-emerald-400"
                  >
                    <option value={3}>3 tentatives</option>
                    <option value={6}>6 tentatives</option>
                    <option value={10}>10 tentatives</option>
                  </select>
                </div>
              </div>
            </div>
          </div>

          <div className="pt-4 border-t border-white/8 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={handleClearCacheClick}
                className="px-3 py-1.5 rounded-lg bg-white/6 hover:bg-white/10 border border-white/10 text-xs text-slate-200 cursor-pointer"
              >
                Vider le cache serveur
              </button>
              <button
                type="button"
                onClick={onResetDefaults}
                className="px-3 py-1.5 rounded-lg bg-white/6 hover:bg-white/10 border border-white/10 text-xs text-slate-300 flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Réinitialiser les 11 sources par défaut
              </button>
            </div>
            <span className="text-xs text-slate-500 tabular-nums">
              {channels.length.toLocaleString('fr-FR')} chaînes uniques actives
            </span>
          </div>
        </section>

        {/* Active M3U Sources Table */}
        <section>
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-base font-semibold text-white">
              Sources Playlists M3U / M3U8 ({m3uSources.length})
            </h2>
          </div>
          <div className="rounded-xl bg-[#0E131B] border border-white/8 overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-white/8 text-[11px] font-medium text-slate-400">
                  <th className="py-3 px-4">Actif</th>
                  <th className="py-3 px-4">Source</th>
                  <th className="py-3 px-4">URL</th>
                  <th className="py-3 px-4 text-right">Chaînes</th>
                  <th className="py-3 px-4 text-right">Latence</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05] text-sm">
                {m3uSources.map((src) => (
                  <tr key={src.id} className="hover:bg-white/[0.02]">
                    <td className="py-3 px-4">
                      <input
                        type="checkbox"
                        checked={src.enabled}
                        onChange={() => onToggleSource(src.id)}
                        aria-label={`Activer ${src.name}`}
                        className="w-4 h-4 accent-emerald-500 cursor-pointer"
                      />
                    </td>
                    <td className="py-3 px-4">
                      <p className="font-medium text-white whitespace-nowrap">{src.name}</p>
                      <p className="text-[11px] text-slate-400">{src.regionLabel}</p>
                    </td>
                    <td className="py-3 px-4 max-w-xs">
                      <p className="text-xs font-mono text-slate-400 truncate" title={src.url}>
                        {src.url}
                      </p>
                      {src.error && (
                        <p className="text-[11px] text-amber-400 mt-0.5 truncate">
                          {src.error}
                        </p>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs text-slate-200 tabular-nums">
                      {typeof src.channelCount === 'number'
                        ? src.channelCount.toLocaleString('fr-FR')
                        : '—'}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs text-slate-400 tabular-nums whitespace-nowrap">
                      {typeof src.latencyMs === 'number' ? `${src.latencyMs} ms` : '—'}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleSingleRefresh(src)}
                          disabled={refreshingId === src.id}
                          className="p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
                          title="Actualiser cette source"
                        >
                          <RefreshCw
                            className={`w-3.5 h-3.5 ${refreshingId === src.id ? 'animate-spin' : ''}`}
                          />
                        </button>
                        {!src.isDefault && (
                          <button
                            type="button"
                            onClick={() => onDeleteSource(src.id)}
                            className="p-1.5 rounded-md text-slate-400 hover:text-rose-400 hover:bg-white/10 cursor-pointer"
                            title="Supprimer cette source"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* EPG XMLTV Sources */}
        <section>
          <h2 className="text-base font-semibold text-white mb-3">
            Sources Guide TV EPG XMLTV ({epgSources.length})
          </h2>
          <div className="rounded-xl bg-[#0E131B] border border-white/8 overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <tbody className="divide-y divide-white/[0.05] text-sm">
                {epgSources.map((src) => (
                  <tr key={src.id} className="hover:bg-white/[0.02]">
                    <td className="py-3 px-4 w-12">
                      <input
                        type="checkbox"
                        checked={src.enabled}
                        onChange={() => onToggleSource(src.id)}
                        aria-label={`Activer ${src.name}`}
                        className="w-4 h-4 accent-emerald-500 cursor-pointer"
                      />
                    </td>
                    <td className="py-3 px-4">
                      <p className="font-medium text-white">{src.name}</p>
                      <p className="text-[11px] text-slate-400">{src.regionLabel}</p>
                    </td>
                    <td className="py-3 px-4">
                      <p className="text-xs font-mono text-slate-400 truncate max-w-md">
                        {src.url}
                      </p>
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      {!src.isDefault && (
                        <button
                          type="button"
                          onClick={() => onDeleteSource(src.id)}
                          className="p-1.5 rounded-md text-slate-400 hover:text-rose-400 hover:bg-white/10 cursor-pointer"
                          title="Supprimer cette source EPG"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
