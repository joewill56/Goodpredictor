import {useMemo, useState} from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {TermInfoButton} from '../components/TermInfoButton';
import {PREVIEW_COMPETITIONS, PREVIEW_TEAMS} from '../data/previewFixtures';

interface TeamsAndStandingsProps {
  onOpenGlossary: (termId?: string) => void;
}

export function TeamAnalyticsPage({onOpenGlossary}: TeamsAndStandingsProps) {
  const [teamAId, setTeamAId] = useState(PREVIEW_TEAMS[0].id);
  const [teamBId, setTeamBId] = useState(PREVIEW_TEAMS[1].id);

  const teamA = PREVIEW_TEAMS.find((t) => t.id === teamAId) ?? PREVIEW_TEAMS[0];
  const teamB = PREVIEW_TEAMS.find((t) => t.id === teamBId) ?? PREVIEW_TEAMS[1];

  const comparisonChart = [
    {metric: 'Home xG', [teamA.shortName]: teamA.homeXgAvg, [teamB.shortName]: teamB.homeXgAvg},
    {metric: 'Away xG', [teamA.shortName]: teamA.awayXgAvg, [teamB.shortName]: teamB.awayXgAvg},
    {metric: 'Home xGA', [teamA.shortName]: teamA.homeXgaAvg, [teamB.shortName]: teamB.homeXgaAvg},
    {metric: 'Away xGA', [teamA.shortName]: teamA.awayXgaAvg, [teamB.shortName]: teamB.awayXgaAvg},
  ];

  const strengthChart = [
    {metric: 'Attack Ratio', [teamA.shortName]: teamA.attackStrength, [teamB.shortName]: teamB.attackStrength},
    {metric: 'Defense Ratio (lower = stronger)', [teamA.shortName]: teamA.defenseStrength, [teamB.shortName]: teamB.defenseStrength},
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-white sm:text-3xl">Team Analytics</h1>
        <p className="mt-1 text-sm text-slate-400">
          Home vs. away expected goal profiles and attack/defense multipliers (preview inputs).
        </p>
      </div>

      {/* Team comparison selectors */}
      <div className="gp-panel grid grid-cols-1 gap-4 rounded-xl p-5 sm:grid-cols-2">
        <label className="block text-xs text-slate-400">
          <span>Compare Team A</span>
          <select
            value={teamAId}
            onChange={(e) => setTeamAId(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-[#087BFF]/25 bg-[#05091B]/90 px-3 py-2 text-sm text-[#F5F7FF] focus:border-[#00D9FF] focus:outline-none"
          >
            {PREVIEW_TEAMS.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} (Elo {t.eloRating})
              </option>
            ))}
          </select>
        </label>

        <label className="block text-xs text-slate-400">
          <span>Compare Team B</span>
          <select
            value={teamBId}
            onChange={(e) => setTeamBId(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-[#087BFF]/25 bg-[#05091B]/90 px-3 py-2 text-sm text-[#F5F7FF] focus:border-[#00D9FF] focus:outline-none"
          >
            {PREVIEW_TEAMS.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} (Elo {t.eloRating})
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* Summary metric tiles */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {[teamA, teamB].map((team, idx) => (
          <div key={`${team.id}-${idx}`} className="gp-panel rounded-xl p-5">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="text-lg font-semibold text-[#F5F7FF]">{team.name}</h2>
              <span className="inline-flex items-center gap-1 font-mono text-xs text-[#00D9FF] tabular-nums">
                Elo {team.eloRating}
                <TermInfoButton termId="elo-rating" onOpenGlossary={onOpenGlossary} />
              </span>
            </div>
            <div className="mt-4 grid grid-cols-3 gap-4 border-t border-[#087BFF]/15 pt-4 text-xs">
              <div>
                <p className="text-slate-400">Matches</p>
                <p className="mt-1 font-mono text-base font-semibold text-[#F5F7FF] tabular-nums">
                  {team.matchesPlayed}
                </p>
              </div>
              <div>
                <p className="text-slate-400">Goal Diff</p>
                <p className="mt-1 font-mono text-base font-semibold text-emerald-400 tabular-nums">
                  {team.goalsFor - team.goalsAgainst >= 0 ? '+' : ''}
                  {team.goalsFor - team.goalsAgainst}
                </p>
              </div>
              <div>
                <p className="text-slate-400">Sample depth</p>
                <p className="mt-1 font-mono text-base font-semibold text-[#F5F7FF] tabular-nums">
                  {Math.round(team.sampleCompleteness * 100)}%
                </p>
              </div>
            </div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="gp-panel rounded-xl p-5">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[#F5F7FF]">
            <span>Home &amp; Away Expected Goals (xG / xGA)</span>
            <TermInfoButton termId="xg" onOpenGlossary={onOpenGlossary} />
          </h3>
          <div className="mt-4 h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={comparisonChart}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(8,123,255,0.16)" />
                <XAxis dataKey="metric" tick={{fill: '#94A3B8', fontSize: 11}} />
                <YAxis tick={{fill: '#94A3B8', fontSize: 11}} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0A1533',
                    borderColor: 'rgba(0,217,255,0.35)',
                    borderRadius: '8px',
                    fontSize: '12px',
                    color: '#F5F7FF',
                  }}
                />
                <Legend wrapperStyle={{fontSize: '12px'}} />
                <Bar dataKey={teamA.shortName} fill="#087BFF" radius={[4, 4, 0, 0]} />
                <Bar dataKey={teamB.shortName} fill="#852BFF" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="gp-panel rounded-xl p-5">
          <h3 className="text-sm font-semibold text-[#F5F7FF]">Relative Strength Multipliers</h3>
          <p className="mt-1 text-xs text-slate-400">
            Baseline 1.00 = competition average. Lower defense ratio indicates fewer goals conceded.
          </p>
          <div className="mt-4 h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={strengthChart}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(8,123,255,0.16)" />
                <XAxis dataKey="metric" tick={{fill: '#94A3B8', fontSize: 11}} />
                <YAxis tick={{fill: '#94A3B8', fontSize: 11}} domain={[0, 1.8]} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0A1533',
                    borderColor: 'rgba(0,217,255,0.35)',
                    borderRadius: '8px',
                    fontSize: '12px',
                    color: '#F5F7FF',
                  }}
                />
                <Legend wrapperStyle={{fontSize: '12px'}} />
                <Bar dataKey={teamA.shortName} fill="#00D9FF" radius={[4, 4, 0, 0]} />
                <Bar dataKey={teamB.shortName} fill="#D52CFF" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </div>
  );
}

export function LeagueStandingsPage({onOpenGlossary}: TeamsAndStandingsProps) {
  const [compId, setCompId] = useState(PREVIEW_COMPETITIONS[0].id);

  const rows = useMemo(() => {
    return PREVIEW_TEAMS.filter((t) => t.competitionId === compId).sort((a, b) => {
      if (b.points !== a.points) return b.points - a.points;
      return b.goalsFor - b.goalsAgainst - (a.goalsFor - a.goalsAgainst);
    });
  }, [compId]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-white sm:text-3xl">League Standings</h1>
        <p className="mt-1 text-sm text-slate-400">
          Preview standings tables paired with model Elo ratings. Real tables sync in Phase 2.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {PREVIEW_COMPETITIONS.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => setCompId(c.id)}
            className={`rounded-lg px-3.5 py-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              compId === c.id
                ? 'bg-[#087BFF] text-[#F5F7FF]'
                : 'border border-[#087BFF]/25 bg-[#0A1533] text-slate-300 hover:border-[#00D9FF]/45 hover:text-[#F5F7FF]'
            }`}
          >
            {c.shortName}
          </button>
        ))}
      </div>

      <div className="gp-panel overflow-x-auto rounded-xl">
        <table className="w-full min-w-[700px] text-left text-xs">
          <thead className="border-b border-[#087BFF]/20 text-slate-400">
            <tr>
              <th className="px-4 py-3 font-medium">#</th>
              <th className="px-4 py-3 font-medium">Team (Preview)</th>
              <th className="px-3 py-3 text-right font-medium">MP</th>
              <th className="px-3 py-3 text-right font-medium">W</th>
              <th className="px-3 py-3 text-right font-medium">D</th>
              <th className="px-3 py-3 text-right font-medium">L</th>
              <th className="px-3 py-3 text-right font-medium">GF:GA</th>
              <th className="px-3 py-3 text-right font-medium">GD</th>
              <th className="px-3 py-3 text-right font-medium">Pts</th>
              <th className="px-3 py-3 text-right font-medium">
                <span className="inline-flex items-center gap-1">
                  Elo
                  <TermInfoButton termId="elo-rating" onOpenGlossary={onOpenGlossary} />
                </span>
              </th>
              <th className="px-4 py-3 font-medium">Form</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#087BFF]/12 font-mono tabular-nums">
            {rows.map((team, idx) => (
              <tr key={team.id} className="transition-colors hover:bg-[#087BFF]/10">
                <td className="px-4 py-3 text-slate-400">{idx + 1}</td>
                <td className="px-4 py-3 font-sans font-medium text-[#F5F7FF]">{team.name}</td>
                <td className="px-3 py-3 text-right text-slate-300">{team.matchesPlayed}</td>
                <td className="px-3 py-3 text-right text-slate-300">{team.won}</td>
                <td className="px-3 py-3 text-right text-slate-300">{team.drawn}</td>
                <td className="px-3 py-3 text-right text-slate-300">{team.lost}</td>
                <td className="px-3 py-3 text-right text-slate-300">
                  {team.goalsFor}:{team.goalsAgainst}
                </td>
                <td className="px-3 py-3 text-right text-slate-200">
                  {team.goalsFor - team.goalsAgainst >= 0 ? '+' : ''}
                  {team.goalsFor - team.goalsAgainst}
                </td>
                <td className="px-3 py-3 text-right font-semibold text-[#F5F7FF]">{team.points}</td>
                <td className="px-3 py-3 text-right text-[#00D9FF]">{team.eloRating}</td>
                <td className="px-4 py-3 font-sans">
                  <div className="flex items-center gap-1">
                    {team.recentForm.map((r, i) => (
                      <span
                        key={`${team.id}-${i}`}
                        className={`inline-flex h-5 w-5 items-center justify-center rounded font-mono text-[10px] font-semibold ${
                          r === 'W'
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : r === 'D'
                              ? 'bg-slate-700/60 text-slate-200'
                              : 'bg-red-500/20 text-red-300'
                        }`}
                      >
                        {r}
                      </span>
                    ))}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
