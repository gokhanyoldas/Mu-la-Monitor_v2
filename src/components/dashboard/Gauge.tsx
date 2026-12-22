import { useTranslation } from "@/hooks/useTranslation";

interface GaugeProps {
  value: number;
  max: number;
  label: string;
  unit?: string;
  size?: number;
  variant?: "primary" | "warning" | "destructive" | "accent";
}

const gaugeColors = {
  primary: "hsl(160, 60%, 45%)",
  warning: "hsl(38, 92%, 50%)",
  destructive: "hsl(0, 72%, 51%)",
  accent: "hsl(200, 80%, 50%)",
};

// Değişken uzunlukta değerlerin (ör. "100", "1.074.605") gauge içinde taşmasını
// engeller: uzun değerler daha küçük fontla ölçeklenir, kısaltılmaya gerek yoktur.
function gaugeFontSize(size: number, valueStr: string): number {
  const base = Math.round((size / 2) * 0.55);
  return valueStr.length > 3 ? Math.max(10, base - 2) : base;
}

export const Gauge = ({
  value,
  max,
  label,
  unit = "%",
  size = 80,
  variant = "primary",
}: GaugeProps) => {
  const { t } = useTranslation();
  const percentage = Math.min(100, Math.max(0, (value / max) * 100));
  const radius = (size - 10) / 2;
  const circumference = Math.PI * radius;
  const offset = circumference - (percentage / 100) * circumference;

  const displayUnit = unit ? t(unit) : "";
  const valueStr = `${value}${displayUnit}`;
  const fs = gaugeFontSize(size, valueStr);

  return (
    <div className="flex flex-col items-center gap-1">
      <svg width={size} height={size / 2 + 10} viewBox={`0 0 ${size} ${size / 2 + 10}`}>
        <path
          d={`M 5 ${size / 2 + 5} A ${radius} ${radius} 0 0 1 ${size - 5} ${size / 2 + 5}`}
          className="gauge-track"
          strokeWidth="4"
        />
        <path
          d={`M 5 ${size / 2 + 5} A ${radius} ${radius} 0 0 1 ${size - 5} ${size / 2 + 5}`}
          className="gauge-fill"
          stroke={gaugeColors[variant]}
          strokeWidth="4"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
        />
        <text
          x={size / 2}
          y={size / 2 + 4}
          textAnchor="middle"
          className="fill-foreground font-mono font-bold"
          fontSize={fs}
          dominantBaseline="middle"
        >
          {valueStr}
        </text>
      </svg>
      <span className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider text-center">
        {t(label)}
      </span>
    </div>
  );
};
