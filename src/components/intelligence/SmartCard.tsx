import { useEffect, useState } from "react";
import { intelligenceHub, type DataCategory } from "@/lib/intelligence-hub";

interface SmartCardProps {
  category: DataCategory;
  children: React.ReactNode;
  onDataUpdate?: (data: any, isLive: boolean) => void;
}

export const SmartCard = ({ category, children, onDataUpdate }: SmartCardProps) => {
  const [isLive, setIsLive] = useState(false);

  useEffect(() => {
    const unsubscribe = intelligenceHub.subscribe(category, (data, live) => {
      setIsLive(live);
      onDataUpdate?.(data, live);
    });

    return unsubscribe;
  }, [category, onDataUpdate]);

  return (
    <div className="relative group/smartcard" data-live={isLive}>
      {children}
    </div>
  );
};
