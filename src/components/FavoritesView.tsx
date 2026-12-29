import { Play, Star, Trash2, Download, Clock, Bell } from 'lucide-react';
import type { Channel } from '../../shared/types.ts';
import { formatHourMinute, formatRelativeDate } from '../lib/epgMatch.ts';
import { exportChannelsToM3u, type ProgramReminder } from '../lib/storage.ts';
import { ChannelLogo } from './ChannelLogo.tsx';

interface FavoritesViewProps {
  favorites: Channel[];
  history: Channel[];
  reminders: ProgramReminder[];
  allChannels: Channel[];
  onPlayChannel: (channel: Channel) => void;
  onToggleFavorite: (channel: Channel) => void;
  onClearHistory: () => void;
  onRemoveReminder: (programId: string) => void;
}

export function FavoritesView({
  favorites,
  history,
  reminders,
  allChannels,
  onPlayChannel,
  onToggleFavorite,
  onClearHistory,
  onRemoveReminder,
}: FavoritesViewProps) {
  return (
    <div className="flex-1 overflow-y-auto bg-[#090C10]">
      <div className="max-w-6xl mx-auto px-5 sm:px-8 py-8 space-y-10">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-white/8">
          <div>
            <h1 className="text-2xl font-semibold text-white">Favoris & Historique</h1>
            <p className="text-sm text-slate-400 mt-1">
              Retrouvez instantanément vos chaînes préférées, vos derniers visionnages et vos rappels TV.
            </p>
          </div>
          {favorites.length > 0 && (
            <button
              type="button"
              onClick={() => exportChannelsToM3u(favorites, 'sunugal-pro-favoris.m3u')}
              className="px-4 py-2 rounded-lg bg-white/8 hover:bg-white/12 border border-white/10 text-xs font-medium text-white flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Exporter mes favoris (.m3u)
            </button>
          )}
        </div>

        {/* Favorites section */}
        <section>
          <div className="flex items-center gap-2 mb-4">
            <Star className="w-4 h-4 text-amber-300" />
            <h2 className="text-base font-semibold text-white">Chaînes favorites</h2>
            <span className="text-xs font-mono text-slate-500 tabular-nums">
              {favorites.length}
            </span>
          </div>

          {favorites.length === 0 ? (
            <div className="rounded-xl bg-[#0C1016] border border-white/8 p-8 text-center">
              <p className="text-sm font-medium text-slate-200 mb-1">
                Aucune chaîne favorite enregistrée
              </p>
              <p className="text-xs text-slate-400">
                Cliquez sur l’étoile d’une chaîne dans l’onglet Direct pour la retrouver ici en un clic.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {favorites.map((ch) => (
                <div
                  key={ch.id}
                  onClick={() => onPlayChannel(ch)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onPlayChannel(ch);
                    }
                  }}
                  className="group flex items-center gap-3 p-3.5 rounded-xl bg-[#0E131B] hover:bg-[#141C27] border border-white/8 transition-colors cursor-pointer"
                >
                  <ChannelLogo name={ch.name} src={ch.logo} size="md" />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-white truncate">{ch.name}</p>
                    <p className="text-xs text-slate-400 truncate mt-0.5">
                      {ch.group}
                      {ch.quality ? ` · ${ch.quality}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleFavorite(ch);
                      }}
                      className="p-1.5 rounded-md text-amber-300 hover:bg-white/10 cursor-pointer"
                      aria-label="Retirer des favoris"
                    >
                      <Star className="w-4 h-4 fill-amber-300" />
                    </button>
                    <Play className="w-4 h-4 text-slate-500 group-hover:text-emerald-400 transition-colors" />
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Reminders section */}
        {reminders.length > 0 && (
          <section>
            <div className="flex items-center gap-2 mb-4">
              <Bell className="w-4 h-4 text-emerald-400" />
              <h2 className="text-base font-semibold text-white">Programmes mémorisés</h2>
              <span className="text-xs font-mono text-slate-500 tabular-nums">
                {reminders.length}
              </span>
            </div>
            <div className="divide-y divide-white/8 rounded-xl bg-[#0E131B] border border-white/8 overflow-hidden">
              {reminders.map((rem) => {
                const matchedCh = allChannels.find((c) => c.id === rem.channelId);
                return (
                  <div
                    key={rem.program.id}
                    className="px-4 py-3.5 flex items-center justify-between gap-4 hover:bg-white/[0.02]"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-white truncate">
                        {rem.program.title}
                      </p>
                      <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
                        {rem.channelName} · {formatRelativeDate(rem.program.start)} ·{' '}
                        {formatHourMinute(rem.program.start)} –{' '}
                        {formatHourMinute(rem.program.stop)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {matchedCh && (
                        <button
                          type="button"
                          onClick={() => onPlayChannel(matchedCh)}
                          className="px-3 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 text-xs font-medium cursor-pointer"
                        >
                          Zapper
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onRemoveReminder(rem.program.id)}
                        className="p-1.5 rounded-md text-slate-400 hover:text-rose-400 hover:bg-white/5 cursor-pointer"
                        aria-label="Supprimer le rappel"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Recent watch history */}
        <section>
          <div className="flex items-center justify-between gap-4 mb-4">
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-slate-400" />
              <h2 className="text-base font-semibold text-white">Récemment regardées</h2>
              <span className="text-xs font-mono text-slate-500 tabular-nums">
                {history.length}
              </span>
            </div>
            {history.length > 0 && (
              <button
                type="button"
                onClick={onClearHistory}
                className="text-xs text-slate-400 hover:text-white transition-colors cursor-pointer"
              >
                Effacer l’historique
              </button>
            )}
          </div>

          {history.length === 0 ? (
            <p className="text-sm text-slate-500">
              Votre historique de lecture apparaîtra ici dès que vous lancerez une chaîne.
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {history.map((ch) => (
                <button
                  key={`${ch.id}-hist`}
                  type="button"
                  onClick={() => onPlayChannel(ch)}
                  className="flex items-center gap-3 p-3 rounded-xl bg-[#0C1016] hover:bg-[#141A23] border border-white/8 text-left transition-colors cursor-pointer"
                >
                  <ChannelLogo name={ch.name} src={ch.logo} size="sm" />
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-100 truncate">{ch.name}</p>
                    <p className="text-[11px] text-slate-400 truncate">{ch.group}</p>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
