import { useLanguage } from "../../context/LanguageContext";

// What a chart's total is split into; options are "admin.breakdown.*" keys.
export default function BreakdownToggle({ options, value, onChange }) {
  const { t } = useLanguage();
  return (
    <div className="period-group breakdown-toggle" role="group" aria-label={t("admin.breakdown.label")}>
      {options.map((option) => (
        <button key={option} type="button" aria-pressed={value === option} onClick={() => onChange(option)}>
          {t(`admin.breakdown.${option}`)}
        </button>
      ))}
    </div>
  );
}
