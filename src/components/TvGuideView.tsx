import { useMemo, useState } from 'react';
import {
  Search,
  RefreshCw,
  Bell,
  BellOff,
  Play,
  X,
  Clock,
  Calendar,
} from 'lucide-react';
import type { Channel, EpgDataPayload, EpgProgram } from '../../shared/types.ts';
import {
  buildEpgIndex,
  formatDurationMinutes,
  formatHourMinute,
  formatRelativeDate,
  resolveEpgChannelId,
} from '../lib/epgMatch.ts';
import type { ProgramReminder } from '../lib/storage.ts';
import { ChannelLogo } from './ChannelLogo.tsx';

interface TvGuideViewProps {
  channels: Channel[];
  epg: EpgDataPayload | null;
  isLoadingEpg: boolean;
  epgError: string | null;
  reminders: ProgramReminder[];
  onRefreshEpg: () => void;
  onPlayChannel: (channel: Channel) => void;
  onToggleReminder: (reminder: ProgramReminder) => void;
}

const PIXELS_PER_MIN = 3.6;
const WINDOW_HOURS = 8;
const WINDOW_MS = WINDOW_HOURS * 60 * 60 * 1000;

export function TvGuideView({
  channels,
  epg,
  isLoadingEpg,
  epgError,
  reminders,
  onRefreshEpg,
  onPlayChannel,
  onToggleReminder,
}: TvGuideViewProps) {
  const [search, setSearch] = useState('');
  const [dayOffset, setDayOffset] = useState<0 | 1>(0);
  const [selectedEntry, setSelectedEntry] = useState<{
    program: EpgProgram;
    channel: Channel;
  } | null>(null);

  const epgIndex = useMemo(() => buildEpgIndex(epg), [epg]);
  const reminderIds = useMemo(
    () => new Set(reminders.map((r) => r.program.id)),
    [reminders]
  );

  const now = Date.now();
  const windowStart = useMemo(() => {
    const d = new Date(now);
    d.setMinutes(0, 0, 0);
    if (dayOffset === 0) {
      d.setHours(d.getHours() - 1);
    } else {
      d.setDate(d.getDate() + 1);
      d.setHours(8, 0, 0, 0);
    }
    return d.getTime();
  }, [dayOffset, Math.floor(now / 60000)]);

  const windowEnd = windowStart + WINDOW_MS;
  const timelineWidthPx = WINDOW_HOURS * 60 * PIXELS_PER_MIN;

  const hourMarks = useMemo(() => {
    const marks: number[] = [];
    for (let i = 0; i <= WINDOW_HOURS; i += 1) {
      marks.push(windowStart + i * 60 * 60 * 1000);
    }
    return marks;
  }, [windowStart]);

  // Build matched rows between loaded channels and XMLTV guide
  const matchedRows = useMemo(() => {
    if (!epg) return [];
    const seenEpgIds = new Set<string>();
    const rows: Array<{ channel: Channel; epgId: string; programs: EpgProgram[] }> = [];
    const q = search.trim().toLowerCase();

    for (const ch of channels) {
      const epgId = resolveEpgChannelId(ch, epgIndex);
      if (!epgId || seenEpgIds.has(epgId)) continue;
      const allProgs = epg.programsByChannel[epgId];
      if (!allProgs || allProgs.length === 0) continue;

      const visibleProgs = allProgs.filter(
        (p) => p.stop > windowStart && p.start < windowEnd
      );
      if (visibleProgs.length === 0) continue;

      if (q) {
        const chMatch = ch.name.toLowerCase().includes(q) || ch.group.toLowerCase().includes(q);
        const progMatch = visibleProgs.some(
          (p) =>
            p.title.toLowerCase().includes(q) ||
            (p.category ?? '').toLowerCase().includes(q)
        );
        if (!chMatch && !progMatch) continue;
      }

      seenEpgIds.add(epgId);
      rows.push({ channel: ch, epgId, programs: visibleProgs });
      if (rows.length >= 90) break;
    }

    return rows;
  }, [channels, epg, epgIndex, search, windowStart, windowEnd]);

  const nowOffsetPx = ((now - windowStart) / 60000) * PIXELS_PER_MIN;
  const showNowLine = now >= windowStart && now <= windowEnd;

  return (
    <div className="flex-1 flex flex-col bg-[#090C10] min-h-0 overflow-hidden">
      {/* Toolbar */}
      <div className="px-5 py-4 border-b border-white/8 bg-[#0C1016] flex flex-col md:flex-row md:items-center justify-between gap-3 shrink-0">
        <div>
          <h1 className="text-xl font-semibold text-white">Guide TV Interactif</h1>
          <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
            {epg
              ? `${matchedRows.length} chaînes synchronisées · ${epg.totalPrograms.toLocaleString('fr-FR')} programmes XMLTV France`
              : isLoadingEpg
                ? 'Téléchargement et décompression du guide XMLTV France…'
                : 'En attente de synchronisation EPG XMLTV.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 sm:w-64 sm:flex-none">
            <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Rechercher un programme ou une chaîne…"
              className="w-full rounded-lg bg-[#141A23] border border-white/10 pl-9 pr-3 py-1.5 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
            />
          </div>

          <div className="flex items-center bg-[#141A23] p-1 rounded-lg border border-white/8">
            <button
              type="button"
              onClick={() => setDayOffset(0)}
              className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                dayOffset === 0
                  ? 'bg-emerald-500 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              Aujourd’hui
            </button>
            <button
              type="button"
              onClick={() => setDayOffset(1)}
              className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                dayOffset === 1
                  ? 'bg-emerald-500 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              Demain
            </button>
          </div>

          <button
            type="button"
            onClick={onRefreshEpg}
            disabled={isLoadingEpg}
            className="px-3 py-1.5 rounded-lg bg-white/8 hover:bg-white/12 border border-white/10 text-xs font-medium text-white flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoadingEpg ? 'animate-spin' : ''}`} />
            Actualiser EPG
          </button>
        </div>
      </div>

      {/* Main EPG timeline grid */}
      <div className="flex-1 overflow-auto relative">
        {epgError && !epg ? (
          <div className="h-full flex flex-col items-center justify-center p-8 text-center">
            <p className="text-base font-medium text-white mb-2">
              Impossible de charger le guide XMLTV
            </p>
            <p className="text-sm text-slate-400 max-w-md mb-5">{epgError}</p>
            <button
              type="button"
              onClick={onRefreshEpg}
              className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-sm cursor-pointer"
            >
              Réessayer le chargement
            </button>
          </div>
        ) : isLoadingEpg && !epg ? (
          <div className="p-6 space-y-3">
            {Array.from({ length: 12 }).map((_, i) => (
              <div key={i} className="flex items-center gap-3 animate-pulse">
                <div className="w-48 h-14 rounded-lg bg-white/5 shrink-0" />
                <div className="flex-1 h-14 rounded-lg bg-white/5" />
              </div>
            ))}
          </div>
        ) : matchedRows.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center p-8 text-center">
            <Calendar className="w-8 h-8 text-slate-500 mb-3" />
            <p className="text-base font-medium text-white mb-1">
              Aucun programme correspondant sur cette plage
            </p>
            <p className="text-sm text-slate-400 max-w-md">
              Essayez un autre mot-clé ou changez de journée. Les chaînes françaises (FR) sont automatiquement associées au guide XMLTV France.
            </p>
          </div>
        ) : (
          <div className="min-w-max">
            {/* Sticky time header */}
            <div className="sticky top-0 z-20 flex bg-[#0E131B] border-b border-white/10">
              <div className="sticky left-0 z-30 w-52 sm:w-60 shrink-0 px-4 py-2.5 bg-[#0E131B] border-r border-white/10 text-xs font-medium text-slate-400 flex items-center">
                Chaîne
              </div>
              <div className="relative h-10" style={{ width: timelineWidthPx }}>
                {hourMarks.map((mark) => {
                  const left = ((mark - windowStart) / 60000) * PIXELS_PER_MIN;
                  return (
                    <div
                      key={mark}
                      className="absolute top-0 bottom-0 border-l border-white/8 pl-2 flex items-center text-xs font-mono text-slate-400 tabular-nums"
                      style={{ left }}
                    >
                      {formatHourMinute(mark)}
                    </div>
                  );
                })}
                {showNowLine && (
                  <div
                    className="absolute top-0 bottom-0 w-px bg-amber-400 z-20"
                    style={{ left: nowOffsetPx }}
                  />
                )}
              </div>
            </div>

            {/* Channel rows */}
            <div className="divide-y divide-white/[0.06] relative">
              {matchedRows.map(({ channel, programs }) => (
                <div key={channel.id} className="flex h-[68px] hover:bg-white/[0.02]">
                  {/* Sticky left channel cell */}
                  <button
                    type="button"
                    onClick={() => onPlayChannel(channel)}
                    className="sticky left-0 z-10 w-52 sm:w-60 shrink-0 px-3.5 bg-[#0C1016] hover:bg-[#141B25] border-r border-white/10 flex items-center gap-3 text-left transition-colors cursor-pointer"
                  >
                    <ChannelLogo name={channel.name} src={channel.logo} size="sm" />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-white truncate">
                        {channel.name}
                      </p>
                      <p className="text-[11px] text-slate-400 truncate">
                        {channel.group}
                      </p>
                    </div>
                  </button>

                  {/* Programs track */}
                  <div className="relative h-full" style={{ width: timelineWidthPx }}>
                    {showNowLine && (
                      <div
                        className="absolute top-0 bottom-0 w-px bg-amber-400/50 pointer-events-none z-10"
                        style={{ left: nowOffsetPx }}
                      />
                    )}
                    {programs.map((prog) => {
                      const clampedStart = Math.max(prog.start, windowStart);
                      const clampedStop = Math.min(prog.stop, windowEnd);
                      const left = ((clampedStart - windowStart) / 60000) * PIXELS_PER_MIN;
                      const width = Math.max(
                        44,
                        ((clampedStop - clampedStart) / 60000) * PIXELS_PER_MIN - 4
                      );
                      const isLive = prog.start <= now && prog.stop > now;
                      const isReminded = reminderIds.has(prog.id);

                      return (
                        <button
                          key={prog.id}
                          type="button"
                          onClick={() => setSelectedEntry({ program: prog, channel })}
                          style={{ left: left + 2, width }}
                          className={`absolute top-1.5 bottom-1.5 rounded-lg px-2.5 py-1.5 text-left overflow-hidden border transition-colors cursor-pointer flex flex-col justify-center ${
                            isLive
                              ? 'bg-emerald-500/18 border-emerald-400/45 hover:bg-emerald-500/25'
                              : 'bg-[#141A23] border-white/8 hover:bg-[#1C2430]'
                          }`}
                        >
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span
                              className={`text-xs font-medium truncate ${
                                isLive ? 'text-emerald-200' : 'text-slate-100'
                              }`}
                            >
                              {prog.title}
                            </span>
                            {isReminded && (
                              <Bell className="w-3 h-3 text-amber-300 shrink-0" />
                            )}
                          </div>
                          <span className="text-[11px] font-mono text-slate-400 truncate tabular-nums mt-0.5">
                            {formatHourMinute(prog.start)} – {formatHourMinute(prog.stop)}
                            {prog.category ? ` · ${prog.category}` : ''}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Program detail drawer */}
      {selectedEntry && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-end"
          onClick={() => setSelectedEntry(null)}
        >
          <div
            className="w-full max-w-md h-full bg-[#0E131B] border-l border-white/10 p-6 flex flex-col overflow-y-auto shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4 pb-5 border-b border-white/8">
              <div className="flex items-center gap-3 min-w-0">
                <ChannelLogo
                  name={selectedEntry.channel.name}
                  src={selectedEntry.channel.logo}
                  size="md"
                />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-white truncate">
                    {selectedEntry.channel.name}
                  </p>
                  <p className="text-xs text-slate-400 truncate">
                    {selectedEntry.channel.group}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedEntry(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
                aria-label="Fermer les détails"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="py-6 flex-1 space-y-4">
              <div>
                <p className="text-xs font-medium text-emerald-400 mb-1.5">
                  {selectedEntry.program.start <= now && selectedEntry.program.stop > now
                    ? 'En direct actuellement'
                    : formatRelativeDate(selectedEntry.program.start)}
                </p>
                <h2 className="text-2xl font-semibold text-white leading-tight">
                  {selectedEntry.program.title}
                </h2>
                {selectedEntry.program.subtitle && (
                  <p className="text-sm text-slate-300 mt-1">
                    {selectedEntry.program.subtitle}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400 font-mono tabular-nums">
                <span className="inline-flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5" />
                  {formatHourMinute(selectedEntry.program.start)} –{' '}
                  {formatHourMinute(selectedEntry.program.stop)}
                </span>
                <span>·</span>
                <span>
                  {formatDurationMinutes(
                    selectedEntry.program.start,
                    selectedEntry.program.stop
                  )}
                </span>
                {selectedEntry.program.category && (
                  <>
                    <span>·</span>
                    <span className="font-sans text-slate-300">
                      {selectedEntry.program.category}
                    </span>
                  </>
                )}
              </div>

              <div className="pt-2 border-t border-white/8">
                <p className="text-sm text-slate-300 leading-relaxed">
                  {selectedEntry.program.description ||
                    'Aucune description détaillée fournie pour ce programme dans le flux XMLTV.'}
                </p>
              </div>
            </div>

            <div className="pt-4 border-t border-white/8 flex flex-col gap-2.5">
              <button
                type="button"
                onClick={() => {
                  onPlayChannel(selectedEntry.channel);
                  setSelectedEntry(null);
                }}
                className="w-full py-2.5 px-4 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <Play className="w-4 h-4 fill-slate-950" />
                Regarder {selectedEntry.channel.name} en direct
              </button>

              {selectedEntry.program.start > now && (
                <button
                  type="button"
                  onClick={() =>
                    onToggleReminder({
                      program: selectedEntry.program,
                      channelName: selectedEntry.channel.name,
                      channelId: selectedEntry.channel.id,
                    })
                  }
                  className="w-full py-2.5 px-4 rounded-lg bg-white/8 hover:bg-white/12 border border-white/10 text-white text-sm font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  {reminderIds.has(selectedEntry.program.id) ? (
                    <>
                      <BellOff className="w-4 h-4 text-amber-300" />
                      Retirer le rappel
                    </>
                  ) : (
                    <>
                      <Bell className="w-4 h-4 text-amber-300" />
                      Mémoriser ce programme
                    </>
                  )}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
