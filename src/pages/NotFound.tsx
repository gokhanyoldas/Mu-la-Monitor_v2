import { Link, useLocation } from "react-router-dom";
import { useEffect } from "react";
import { useTranslation } from "@/hooks/useTranslation";

const NotFound = () => {
  const { t } = useTranslation();
  const location = useLocation();

  useEffect(() => {
    console.error("404 Error: User attempted to access non-existent route:", location.pathname);
  }, [location.pathname]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-muted">
      <div className="text-center px-4">
        <p className="mb-2 text-[10px] font-mono text-muted-foreground">HTTP 404</p>
        <h1 className="mb-4 text-4xl font-bold">404</h1>
        <p className="mb-2 text-xl text-muted-foreground">{t("Sayfa bulunamadı")}</p>
        <p className="mb-4 font-mono text-xs text-muted-foreground/70 break-all">
          {location.pathname}
        </p>
        <Link to="/" className="text-primary underline hover:text-primary/90">
          {t("Ana Sayfaya Dön")}
        </Link>
      </div>
    </div>
  );
};

export default NotFound;
