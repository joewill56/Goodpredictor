import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  fetchHealth,
  resolveApiBaseUrl,
  type HealthResponse,
} from '../services/apiClient';
import {
  computeCalibrationSummary,
  describeApiError,
  fetchCompetitionsRaw,
  fetchFixturesRaw,
  fetchResultsRaw,
  fetchStandingsRaw,
  fetchTeamsRaw,
  mapCompetitionRow,
  mapFixturesToEnriched,
  mapResultRow,
  mapStandingRow,
  mapTeamRow,
  type RawFixtureRow,
} from '../services/footballApi';
import type {
  CalibrationSummary,
  Competition,
  EnrichedFixture,
  MatchResultEntry,
  StandingEntry,
  TeamStats,
} from '../types/football';

export type FootballDataSection =
  | 'fixtures'
  | 'competitions'
  | 'teams'
  | 'standings'
  | 'results';

export interface FootballDataErrors {
  fixtures: string | null;
  competitions: string | null;
  teams: string | null;
  standings: string | null;
  results: string | null;
}

export type BackendConnectionStatus = 'loading' | 'connected' | 'empty' | 'partial' | 'error';

export interface FootballDataState {
  fixtures: EnrichedFixture[];
  competitions: Competition[];
  teams: TeamStats[];
  standings: StandingEntry[];
  results: MatchResultEntry[];
  calibration: CalibrationSummary;
  loading: boolean;
  refreshing: boolean;
  errors: FootballDataErrors;
  health: HealthResponse | null;
  apiBaseUrl: string;
  lastUpdated: Date | null;
  status: BackendConnectionStatus;
  refresh: () => void;
  retrySection: (section: FootballDataSection) => void;
}

const EMPTY_ERRORS: FootballDataErrors = {
  fixtures: null,
  competitions: null,
  teams: null,
  standings: null,
  results: null,
};

function mergeFixtureRows(scheduled: RawFixtureRow[], live: RawFixtureRow[]): RawFixtureRow[] {
  const byId = new Map<string, RawFixtureRow>();
  for (const row of live) byId.set(row.id, row);
  for (const row of scheduled) {
    if (!byId.has(row.id)) byId.set(row.id, row);
  }
  return Array.from(byId.values()).sort(
    (a, b) => new Date(a.kickoff_utc).getTime() - new Date(b.kickoff_utc).getTime()
  );
}

export function useFootballData(): FootballDataState {
  const [rawFixtures, setRawFixtures] = useState<RawFixtureRow[]>([]);
  const [competitions, setCompetitions] = useState<Competition[]>([]);
  const [teams, setTeams] = useState<TeamStats[]>([]);
  const [standings, setStandings] = useState<StandingEntry[]>([]);
  const [results, setResults] = useState<MatchResultEntry[]>([]);
  const [errors, setErrors] = useState<FootballDataErrors>(EMPTY_ERRORS);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const apiBaseUrl = useMemo(() => resolveApiBaseUrl(), []);
  const abortRef = useRef<AbortController | null>(null);
  const hasLoadedOnceRef = useRef(false);

  const loadAll = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    if (hasLoadedOnceRef.current) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }

    const [healthRes, scheduledRes, liveRes, compsRes, teamsRes, standingsRes, resultsRes] =
      await Promise.allSettled([
        fetchHealth(controller.signal),
        fetchFixturesRaw({status: 'SCHEDULED', limit: 100}, controller.signal),
        fetchFixturesRaw({status: 'LIVE', limit: 100}, controller.signal),
        fetchCompetitionsRaw(controller.signal),
        fetchTeamsRaw(undefined, controller.signal),
        fetchStandingsRaw(undefined, controller.signal),
        fetchResultsRaw({limit: 100}, controller.signal),
      ]);

    if (controller.signal.aborted) return;

    setHealth(healthRes.status === 'fulfilled' ? healthRes.value : null);

    const nextErrors: FootballDataErrors = {
      fixtures: null,
      competitions: null,
      teams: null,
      standings: null,
      results: null,
    };

    const scheduledRows = scheduledRes.status === 'fulfilled' ? scheduledRes.value : [];
    const liveRows = liveRes.status === 'fulfilled' ? liveRes.value : [];

    if (scheduledRes.status === 'rejected' && liveRes.status === 'rejected') {
      nextErrors.fixtures = describeApiError(scheduledRes.reason);
      setRawFixtures([]);
    } else {
      if (scheduledRes.status === 'rejected') {
        nextErrors.fixtures = describeApiError(scheduledRes.reason);
      } else if (liveRes.status === 'rejected') {
        nextErrors.fixtures = describeApiError(liveRes.reason);
      }
      setRawFixtures(mergeFixtureRows(scheduledRows, liveRows));
    }

    if (compsRes.status === 'fulfilled') {
      setCompetitions(compsRes.value.map(mapCompetitionRow));
    } else {
      nextErrors.competitions = describeApiError(compsRes.reason);
      setCompetitions([]);
    }

    if (teamsRes.status === 'fulfilled') {
      setTeams(teamsRes.value.map(mapTeamRow));
    } else {
      nextErrors.teams = describeApiError(teamsRes.reason);
      setTeams([]);
    }

    if (standingsRes.status === 'fulfilled') {
      setStandings(standingsRes.value.map(mapStandingRow));
    } else {
      nextErrors.standings = describeApiError(standingsRes.reason);
      setStandings([]);
    }

    if (resultsRes.status === 'fulfilled') {
      setResults(resultsRes.value.map(mapResultRow));
    } else {
      nextErrors.results = describeApiError(resultsRes.reason);
      setResults([]);
    }

    setErrors(nextErrors);
    setLoading(false);
    setRefreshing(false);
    hasLoadedOnceRef.current = true;
    setLastUpdated(new Date());
  }, []);

  const retrySection = useCallback(async (section: FootballDataSection) => {
    setRefreshing(true);
    try {
      if (section === 'fixtures') {
        const [scheduledRes, liveRes] = await Promise.allSettled([
          fetchFixturesRaw({status: 'SCHEDULED', limit: 100}),
          fetchFixturesRaw({status: 'LIVE', limit: 100}),
        ]);
        const scheduledRows = scheduledRes.status === 'fulfilled' ? scheduledRes.value : [];
        const liveRows = liveRes.status === 'fulfilled' ? liveRes.value : [];
        if (scheduledRes.status === 'rejected' && liveRes.status === 'rejected') {
          setErrors((prev) => ({...prev, fixtures: describeApiError(scheduledRes.reason)}));
        } else {
          setRawFixtures(mergeFixtureRows(scheduledRows, liveRows));
          setErrors((prev) => ({
            ...prev,
            fixtures:
              scheduledRes.status === 'rejected'
                ? describeApiError(scheduledRes.reason)
                : liveRes.status === 'rejected'
                  ? describeApiError(liveRes.reason)
                  : null,
          }));
        }
      } else if (section === 'competitions') {
        const rows = await fetchCompetitionsRaw();
        setCompetitions(rows.map(mapCompetitionRow));
        setErrors((prev) => ({...prev, competitions: null}));
      } else if (section === 'teams') {
        const rows = await fetchTeamsRaw();
        setTeams(rows.map(mapTeamRow));
        setErrors((prev) => ({...prev, teams: null}));
      } else if (section === 'standings') {
        const rows = await fetchStandingsRaw();
        setStandings(rows.map(mapStandingRow));
        setErrors((prev) => ({...prev, standings: null}));
      } else if (section === 'results') {
        const rows = await fetchResultsRaw({limit: 100});
        setResults(rows.map(mapResultRow));
        setErrors((prev) => ({...prev, results: null}));
      }
      setLastUpdated(new Date());
    } catch (err) {
      setErrors((prev) => ({...prev, [section]: describeApiError(err)}));
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
    return () => {
      abortRef.current?.abort();
    };
  }, [loadAll]);

  const fixtures = useMemo(
    () => mapFixturesToEnriched(rawFixtures, competitions, teams),
    [rawFixtures, competitions, teams]
  );

  const calibration = useMemo(() => computeCalibrationSummary(results), [results]);

  const status: BackendConnectionStatus = useMemo(() => {
    if (loading) return 'loading';
    const errorCount = Object.values(errors).filter(Boolean).length;
    const totalRows =
      fixtures.length + competitions.length + teams.length + standings.length + results.length;
    if (errorCount === 5) return 'error';
    if (errorCount > 0) return 'partial';
    if (totalRows === 0) return 'empty';
    return 'connected';
  }, [loading, errors, fixtures.length, competitions.length, teams.length, standings.length, results.length]);

  return {
    fixtures,
    competitions,
    teams,
    standings,
    results,
    calibration,
    loading,
    refreshing,
    errors,
    health,
    apiBaseUrl,
    lastUpdated,
    status,
    refresh: () => {
      void loadAll();
    },
    retrySection,
  };
}
