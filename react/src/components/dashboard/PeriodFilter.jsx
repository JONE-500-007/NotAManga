import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useLanguage } from "../../context/LanguageContext";
import { AUDIENCES, DEFAULT_PRESET, PRESETS, UNITS, readPeriod, utcToday } from "../../utils/statsPeriods";

function CustomRange({ from, to, earliest, active, onApply }) {
  const { t } = useLanguage();
  const [draft, setDraft] = useState({ from, to });
  const today = utcToday();
  const valid = draft.from && draft.to && draft.from <= draft.to && draft.to <= today;
  const changed = draft.from !== from || draft.to !== to;

  return (
    <form
      className={`period-custom${active ? " active" : ""}`}
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) onApply(draft);
      }}
    >
      <input
        type="date"
        aria-label={t("admin.period.from")}
        value={draft.from}
        min={earliest}
        max={draft.to || today}
        onChange={(e) => setDraft({ ...draft, from: e.target.value })}
      />
      <span aria-hidden="true">–</span>
      <input
        type="date"
        aria-label={t("admin.period.to")}
        value={draft.to}
        min={draft.from}
        max={today}
        onChange={(e) => setDraft({ ...draft, to: e.target.value })}
      />
      <button type="submit" disabled={!valid || (active && !changed)}>
        {t("admin.period.apply")}
      </button>
    </form>
  );
}

// The one date filter at the top of a statistics page; everything below it
// follows. `shown` is the period of the data on screen, `children` go at the
// end of the row.
export default function PeriodFilter({ shown, earliest, children }) {
  const { t } = useLanguage();
  const [params, setParams] = useSearchParams();
  const period = readPeriod(params);

  const update = (changes) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    setParams(next, { replace: true });
  };

  const from = period.from === "all" ? shown?.from || period.to : period.from;

  return (
    <div className="period-filter">
      <div className="period-group" role="group" aria-label={t("admin.period.range")}>
        {PRESETS.map(({ key }) => (
          <button
            key={key}
            type="button"
            aria-pressed={period.preset === key}
            onClick={() => update({ range: key === DEFAULT_PRESET ? null : key, from: null, to: null, unit: null })}
          >
            {t(`admin.period.${key}`)}
          </button>
        ))}
      </div>
      {/* The key starts the inputs over whenever the period changes elsewhere. */}
      <CustomRange
        key={`${from}:${period.to}`}
        from={from}
        to={period.to}
        earliest={earliest || undefined}
        active={period.preset === "custom"}
        onApply={(range) => update({ ...range, range: null, unit: null })}
      />
      <div className="period-group" role="group" aria-label={t("admin.period.groupBy")}>
        {UNITS.map((unit) => (
          <button key={unit} type="button" aria-pressed={(shown?.unit || period.unit) === unit} onClick={() => update({ unit })}>
            {t(`admin.dashboard.unit.${unit}`)}
          </button>
        ))}
      </div>
      <div className="period-group" role="group" aria-label={t("admin.audience.label")}>
        {AUDIENCES.map((audience) => (
          <button
            key={audience}
            type="button"
            aria-pressed={period.audience === audience}
            onClick={() => update({ audience: audience === "all" ? null : audience })}
          >
            {t(`admin.audience.show.${audience}`)}
          </button>
        ))}
      </div>
      {children}
    </div>
  );
}
