import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { render, screen, fireEvent } from "@testing-library/react";
import { PublicFooterLegal } from "../components/PublicFooterLegal";

const ROOT = path.resolve(__dirname, "../..");

function read(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}

describe("SEO metadata — index.html", () => {
  const html = read("index.html");

  it("has a clean Turkish title", () => {
    expect(html).toMatch(/<title>[^<]*<\/title>/);
    expect(html).toContain("<title>Muğla Monitor — Muğla'nın Yaşayan Şehir İstihbarat Platformu</title>");
  });

  it("has a meta description", () => {
    expect(html).toMatch(/<meta name="description" content="[^"]+"/);
  });

  it("links the favicon", () => {
    expect(html).toContain('<link rel="icon" href="/favicon.ico" />');
  });

  it("has the required Open Graph tags", () => {
    expect(html).toContain('property="og:type" content="website"');
    expect(html).toContain('property="og:url" content="https://muglamonitor.vercel.app/"');
    expect(html).toMatch(/property="og:title" content="[^"]+"/);
    expect(html).toMatch(/property="og:description" content="[^"]+"/);
    expect(html).toContain('property="og:image" content="https://muglamonitor.vercel.app/og-image.svg"');
  });

  it("has the Twitter Card tag", () => {
    expect(html).toContain('name="twitter:card" content="summary_large_image"');
  });
});

describe("SEO metadata — robots.txt", () => {
  const robots = read("public/robots.txt");

  it("allows / and /vatandas, and disallows /yonetim", () => {
    expect(robots).toMatch(/Allow: \//);
    expect(robots).toMatch(/Allow: \/vatandas/);
    expect(robots).toMatch(/Disallow: \/yonetim/);
  });
});

describe("SEO metadata — sitemap.xml", () => {
  const sitemap = read("public/sitemap.xml");

  it("lists the site root and the /vatandas alias", () => {
    expect(sitemap).toContain("<loc>https://muglamonitor.vercel.app/</loc>");
    expect(sitemap).toContain("<loc>https://muglamonitor.vercel.app/vatandas</loc>");
  });
});

describe("Public footer legal links", () => {
  it("renders Gizlilik Politikası, Kullanım Koşulları and İletişim links", () => {
    render(<PublicFooterLegal />);
    expect(screen.getByTestId("footer-legal-privacy")).toHaveTextContent("Gizlilik Politikası");
    expect(screen.getByTestId("footer-legal-terms")).toHaveTextContent("Kullanım Koşulları");
    expect(screen.getByTestId("footer-legal-contact")).toHaveTextContent("İletişim");
  });

  it("opens the privacy modal and mentions official/open sources", () => {
    render(<PublicFooterLegal />);
    fireEvent.click(screen.getByTestId("footer-legal-privacy"));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText(/AFAD/)).toBeInTheDocument();
    expect(screen.getByText(/MGM/)).toBeInTheDocument();
    expect(screen.getByText(/ADM Elektrik/)).toBeInTheDocument();
    expect(screen.getByText(/MUSKİ/)).toBeInTheDocument();
    expect(screen.getByText(/TÜİK/)).toBeInTheDocument();
    expect(screen.getByText(/OpenStreetMap/)).toBeInTheDocument();
  });

  it("Index.tsx footer includes the legal links component", () => {
    const idx = read("src/pages/Index.tsx");
    expect(idx).toContain('import { PublicFooterLegal } from "@/components/PublicFooterLegal";');
    expect(idx).toContain("<PublicFooterLegal />");
  });

  it("opens the terms modal and the contact modal without private emails", () => {
    render(<PublicFooterLegal />);
    fireEvent.click(screen.getByTestId("footer-legal-terms"));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText(/bilgilendirme amaçlıdır/)).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("footer-legal-contact"));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.queryByText(/@[\w.-]+\.(com|tr|org|net)/)).not.toBeInTheDocument();
  });
});
