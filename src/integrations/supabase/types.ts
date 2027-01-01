export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.1"
  }
  public: {
    Tables: {
      alert_events: {
        Row: {
          body: string | null
          created_at: string
          id: number
          lat: number | null
          lon: number | null
          metadata: Json
          severity: string
          source: string | null
          title: string
          type: string
        }
        Insert: {
          body?: string | null
          created_at?: string
          id?: number
          lat?: number | null
          lon?: number | null
          metadata?: Json
          severity?: string
          source?: string | null
          title: string
          type: string
        }
        Update: {
          body?: string | null
          created_at?: string
          id?: number
          lat?: number | null
          lon?: number | null
          metadata?: Json
          severity?: string
          source?: string | null
          title?: string
          type?: string
        }
        Relationships: []
      }
      ai_summaries: {
        Row: {
          date: string
          generated_at: string
          id: string
          summary: string
          type: string
        }
        Insert: {
          date?: string
          generated_at?: string
          id?: string
          summary: string
          type: string
        }
        Update: {
          date?: string
          generated_at?: string
          id?: string
          summary?: string
          type?: string
        }
        Relationships: []
      }
      anomaly_alerts: {
        Row: {
          baseline_num: number | null
          category: string
          description: string | null
          detected_at: string
          id: string
          is_active: boolean
          metric_key: string
          severity: string
          title: string
          value_num: number | null
        }
        Insert: {
          baseline_num?: number | null
          category: string
          description?: string | null
          detected_at?: string
          id?: string
          is_active?: boolean
          metric_key: string
          severity: string
          title: string
          value_num?: number | null
        }
        Update: {
          baseline_num?: number | null
          category?: string
          description?: string | null
          detected_at?: string
          id?: string
          is_active?: boolean
          metric_key?: string
          severity?: string
          title?: string
          value_num?: number | null
        }
        Relationships: []
      }
      bus_schedule: {
        Row: {
          content_hash: string
          day_type: string
          departures: string[]
          direction: number
          fetched_at: string
          id: string
          line_code: string
          operator: string
          route_name: string
          source_url: string
          stops: Json
          updated_at: string
        }
        Insert: {
          content_hash?: string
          day_type?: string
          departures?: string[]
          direction?: number
          fetched_at?: string
          id?: string
          line_code?: string
          operator?: string
          route_name?: string
          source_url?: string
          stops?: Json
          updated_at?: string
        }
        Update: {
          content_hash?: string
          day_type?: string
          departures?: string[]
          direction?: number
          fetched_at?: string
          id?: string
          line_code?: string
          operator?: string
          route_name?: string
          source_url?: string
          stops?: Json
          updated_at?: string
        }
        Relationships: []
      }
      historical_snapshots: {
        Row: {
          category: string
          created_at: string | null
          id: number
          metric_key: string
          snapshot_date: string
          source: string | null
          unit: string | null
          value_num: number | null
          value_text: string | null
        }
        Insert: {
          category: string
          created_at?: string | null
          id?: number
          metric_key: string
          snapshot_date: string
          source?: string | null
          unit?: string | null
          value_num?: number | null
          value_text?: string | null
        }
        Update: {
          category?: string
          created_at?: string | null
          id?: number
          metric_key?: string
          snapshot_date?: string
          source?: string | null
          unit?: string | null
          value_num?: number | null
          value_text?: string | null
        }
        Relationships: []
      }
      live_data_cache: {
        Row: {
          data: Json
          data_type: string
          error: string | null
          expires_at: string | null
          fetched_at: string
          id: string
          last_checked_at: string | null
          source: string | null
        }
        Insert: {
          data: Json
          data_type: string
          error?: string | null
          expires_at?: string | null
          fetched_at?: string
          id?: string
          last_checked_at?: string | null
          source?: string | null
        }
        Update: {
          data?: Json
          data_type?: string
          error?: string | null
          expires_at?: string | null
          fetched_at?: string
          id?: string
          last_checked_at?: string | null
          source?: string | null
        }
        Relationships: []
      }
      monitored_accounts: {
        Row: {
          channel_id: string | null
          created_at: string
          display_name: string | null
          id: string
          is_active: boolean
          last_checked: string | null
          platform: string
          username: string
        }
        Insert: {
          channel_id?: string | null
          created_at?: string
          display_name?: string | null
          id?: string
          is_active?: boolean
          last_checked?: string | null
          platform: string
          username: string
        }
        Update: {
          channel_id?: string | null
          created_at?: string
          display_name?: string | null
          id?: string
          is_active?: boolean
          last_checked?: string | null
          platform?: string
          username?: string
        }
        Relationships: []
      }
      social_posts: {
        // Not: district/category/sentiment_score/lat/lon/entities/is_duplicate
        // kolonları 20260821000001_intelligence_platform migrasyonuyla eklendi;
        // CLI type-regen yapılana kadar burada elle tanımlı.
        Row: {
          analyzed_at: string | null
          author: string | null
          collected_at: string | null
          content: string
          content_hash: string | null
          id: string
          keywords_matched: string[] | null
          platform: string
          published_at: string | null
          sentiment: string | null
          sentiment_confidence: number | null
          sentiment_method: string | null
          region?: string | null
          url?: string | null
          district?: string | null
          category?: string | null
          sentiment_score?: number | null
          entities?: Json | null
          lat?: number | null
          lon?: number | null
          is_duplicate?: boolean | null
          cluster_id?: number | null
          raw_metadata?: Json | null
          source_type?: string | null
          source_instance?: string | null
          verification_status?: string | null
          verification_score?: number | null
          corroboration_count?: number | null
        }
        Insert: {
          analyzed_at?: string | null
          author?: string | null
          collected_at?: string | null
          content: string
          id?: string
          keywords_matched?: string[] | null
          platform: string
          published_at?: string | null
          region?: string | null
          raw_metadata?: Json | null
          sentiment?: string | null
          sentiment_confidence?: number | null
          sentiment_method?: string | null
          url?: string | null
          district?: string | null
          category?: string | null
          sentiment_score?: number | null
          entities?: Json | null
          lat?: number | null
          lon?: number | null
          is_duplicate?: boolean | null
          cluster_id?: number | null
          source_type?: string | null
          source_instance?: string | null
          verification_status?: string | null
          verification_score?: number | null
          corroboration_count?: number | null
        }
        Update: {
          analyzed_at?: string | null
          author?: string | null
          collected_at?: string | null
          content?: string
          id?: string
          keywords_matched?: string[] | null
          platform?: string
          published_at?: string | null
          region?: string | null
          raw_metadata?: Json | null
          sentiment?: string | null
          sentiment_confidence?: number | null
          sentiment_method?: string | null
          url?: string | null
          source_type?: string | null
          source_instance?: string | null
          verification_status?: string | null
          verification_score?: number | null
          corroboration_count?: number | null
        }
        Relationships: []
      }
      social_posts_daily_rollup: {
        // Ham social_posts satırları budandıktan sonra korunan günlük özet.
        // 20261127000003_data_lifecycle_retention.sql ile tanımlanır.
        Row: {
          avg_sentiment: number | null
          category: string
          day: string
          district: string
          platform: string
          post_count: number
          sentiment: string
        }
        Insert: {
          avg_sentiment?: number | null
          category?: string
          day: string
          district?: string
          platform?: string
          post_count?: number
          sentiment?: string
        }
        Update: {
          avg_sentiment?: number | null
          category?: string
          day?: string
          district?: string
          platform?: string
          post_count?: number
          sentiment?: string
        }
        Relationships: []
      }
      user_preferences: {
        Row: {
          created_at: string | null
          id: number
          preferences: Json
          updated_at: string | null
          user_id: string
        }
        Insert: {
          created_at?: string | null
          id?: string
          preferences?: Json
          updated_at?: string | null
          user_id: string
        }
        Update: {
          created_at?: string | null
          id?: string
          preferences?: Json
          updated_at?: string | null
          user_id?: string
        }
        Relationships: []
      }
      news_sources: {
        Row: {
          category: string | null
          created_at: string | null
          created_by: string | null
          id: string
          is_active: boolean
          name: string
          region: string | null
          rss_url: string | null
          url: string
        }
        Insert: {
          category?: string | null
          created_at?: string | null
          created_by?: string | null
          id?: string
          is_active?: boolean
          name?: string
          region?: string | null
          rss_url?: string | null
          url?: string
        }
        Update: {
          category?: string | null
          created_at?: string | null
          created_by?: string | null
          id?: string
          is_active?: boolean
          name?: string
          region?: string | null
          rss_url?: string | null
          url?: string
        }
        Relationships: []
      }

      email_alerts: {
        Row: {
          alert_keyword: string | null
          article_snippet: string | null
          article_title: string
          article_url: string | null
          created_at: string | null
          email_received_at: string | null
          id: string
          processed: boolean | null
          published_at: string | null
          social_post_id: string | null
          source: string
          source_domain: string | null
        }
        Insert: {
          alert_keyword?: string | null
          article_snippet?: string | null
          article_title?: string
          article_url?: string | null
          created_at?: string | null
          email_received_at?: string | null
          id?: string
          processed?: boolean | null
          published_at?: string | null
          social_post_id?: string | null
          source?: string
          source_domain?: string | null
        }
        Update: {
          alert_keyword?: string | null
          article_snippet?: string | null
          article_title?: string
          article_url?: string | null
          created_at?: string | null
          email_received_at?: string | null
          id?: string
          processed?: boolean | null
          published_at?: string | null
          social_post_id?: string | null
          source?: string
          source_domain?: string | null
        }
        Relationships: []
      }

      osint_searches: {
        Row: {
          found_count: number | null
          id: string
          platform_count: number | null
          query: string
          results: Json | null
          search_type: string
          searched_at: string | null
          user_agent: string | null
        }
        Insert: {
          found_count?: number | null
          id?: string
          platform_count?: number | null
          query: string
          results?: Json | null
          search_type?: string
          searched_at?: string | null
          user_agent?: string | null
        }
        Update: {
          found_count?: number | null
          id?: string
          platform_count?: number | null
          query?: string
          results?: Json | null
          search_type?: string
          searched_at?: string | null
          user_agent?: string | null
        }
        Relationships: []
      }
      source_health: {
        Row: {
          avg_latency_ms: number | null
          circuit_open_until: string | null
          consecutive_failures: number
          last_attempt_at: string | null
          last_error: string | null
          last_failure_at: string | null
          last_http_status: number | null
          last_status: string | null
          last_success_at: string | null
          source_name: string
          source_url: string | null
          total_failure: number
          total_success: number
          updated_at: string
        }
        Insert: {
          avg_latency_ms?: number | null
          circuit_open_until?: string | null
          consecutive_failures?: number
          last_attempt_at?: string | null
          last_error?: string | null
          last_failure_at?: string | null
          last_http_status?: number | null
          last_status?: string | null
          last_success_at?: string | null
          source_name: string
          source_url?: string | null
          total_failure?: number
          total_success?: number
          updated_at?: string
        }
        Update: {
          avg_latency_ms?: number | null
          circuit_open_until?: string | null
          consecutive_failures?: number
          last_attempt_at?: string | null
          last_error?: string | null
          last_failure_at?: string | null
          last_http_status?: number | null
          last_status?: string | null
          last_success_at?: string | null
          source_name?: string
          source_url?: string | null
          total_failure?: number
          total_success?: number
          updated_at?: string
        }
        Relationships: []
      }
      source_reliability: {
        Row: {
          accurate_posts: number | null
          first_seen_at: string | null
          id: string
          last_seen_at: string | null
          platform: string
          reliability_score: number | null
          source_name: string
          total_posts: number | null
        }
        Insert: {
          accurate_posts?: number | null
          first_seen_at?: string | null
          id?: string
          last_seen_at?: string | null
          platform: string
          reliability_score?: number | null
          source_name: string
          total_posts?: number | null
        }
        Update: {
          accurate_posts?: number | null
          first_seen_at?: string | null
          id?: string
          last_seen_at?: string | null
          platform?: string
          reliability_score?: number | null
          source_name?: string
          total_posts?: number | null
        }
        Relationships: []
      }
      social_analyses: {
        Row: {
          analyzed_at: string
          content: string
          created_at: string
          engagement_count: number | null
          id: string
          keyword_id: string | null
          platform: string
          sentiment: string | null
          sentiment_score: number | null
          source_author: string | null
          source_url: string | null
          summary: string | null
          user_id: string
        }
        Insert: {
          analyzed_at?: string
          content: string
          created_at?: string
          engagement_count?: number | null
          id?: string
          keyword_id?: string | null
          platform: string
          sentiment?: string | null
          sentiment_score?: number | null
          source_author?: string | null
          source_url?: string | null
          summary?: string | null
          user_id: string
        }
        Update: {
          analyzed_at?: string
          content?: string
          created_at?: string
          engagement_count?: number | null
          id?: string
          keyword_id?: string | null
          platform?: string
          sentiment?: string | null
          sentiment_score?: number | null
          source_author?: string | null
          source_url?: string | null
          summary?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "social_analyses_keyword_id_fkey"
            columns: ["keyword_id"]
            isOneToOne: false
            referencedRelation: "social_keywords"
            referencedColumns: ["id"]
          },
        ]
      }
      social_keywords: {
        Row: {
          category: string | null
          created_at: string
          created_by: string | null
          district: string | null
          id: string
          is_active: boolean
          is_learned: boolean | null
          keyword: string | null
          layer: string | null
          platform: string
          region: string | null
          source_context: string | null
          term: string | null
          updated_at: string | null
          user_id: string | null
          weight: number | null
        }
        Insert: {
          category?: string | null
          created_at?: string
          created_by?: string | null
          district?: string | null
          id?: string
          is_active?: boolean
          is_learned?: boolean | null
          keyword?: string | null
          layer?: string | null
          platform?: string
          region?: string | null
          source_context?: string | null
          term?: string | null
          updated_at?: string | null
          user_id?: string | null
          weight?: number | null
        }
        Update: {
          category?: string | null
          created_at?: string
          created_by?: string | null
          district?: string | null
          id?: string
          is_active?: boolean
          is_learned?: boolean | null
          keyword?: string | null
          layer?: string | null
          platform?: string
          region?: string | null
          source_context?: string | null
          term?: string | null
          updated_at?: string | null
          user_id?: string | null
          weight?: number | null
        }
        Relationships: []
      }
      social_trends: {
        Row: {
          avg_confidence: number | null
          created_at: string | null
          id: string
          mention_count: number | null
          negative_count: number | null
          neutral_count: number | null
          period_end: string
          period_start: string
          period_type: string
          platform: string | null
          positive_count: number | null
          region: string | null
          top_keywords: string[] | null
        }
        Insert: {
          avg_confidence?: number | null
          created_at?: string | null
          id?: string
          mention_count?: number | null
          negative_count?: number | null
          neutral_count?: number | null
          period_end: string
          period_start: string
          period_type?: string
          platform?: string | null
          positive_count?: number | null
          region?: string | null
          top_keywords?: string[] | null
        }
        Update: {
          avg_confidence?: number | null
          created_at?: string | null
          id?: string
          mention_count?: number | null
          negative_count?: number | null
          neutral_count?: number | null
          period_end?: string
          period_start?: string
          period_type?: string
          platform?: string | null
          positive_count?: number | null
          region?: string | null
          top_keywords?: string[] | null
        }
        Relationships: []
      }
      newsletter_subscribers: {
        // NOT: 20261128000004_newsletter_and_telegram_subscriptions.sql bu tabloyu
        // KVKK/İYS uyumlu ANONİM şemayla (email/districts/status/consent_*) yeniden
        // tanımlar ve doğrudan public erişimi RLS + RPC ile kapatır. Yeni akış
        // tabloya dokunmaz; yalnızca `subscribe_newsletter` / `verify_newsletter_subscription`
        // / `unsubscribe_newsletter` RPC'lerini kullanır (aşağıdaki Functions bloğu).
        // Aşağıdaki eski (user_id) imza, kaldırılana kadar mevcut kullanıcı hook'u
        // için korunmaktadır.
        Row: {
          created_at: string
          email: string
          id: string
          preferred_language: string
          subscribed: boolean
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          email: string
          id?: string
          preferred_language?: string
          subscribed?: boolean
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          email?: string
          id?: string
          preferred_language?: string
          subscribed?: boolean
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      telegram_subscribers: {
        // İsteğe bağlı, ilçe filtreli Telegram uyarı aboneleri.
        // 20261128000004_newsletter_and_telegram_subscriptions.sql ile tanımlanır.
        // Yalnızca service_role ve telegram-webhook edge function erişir (public erişim yok).
        Row: {
          chat_id: number
          consented_at: string
          districts: string[]
          is_active: boolean
          unsubscribed_at: string | null
          username: string | null
        }
        Insert: {
          chat_id: number
          consented_at?: string
          districts?: string[]
          is_active?: boolean
          unsubscribed_at?: string | null
          username?: string | null
        }
        Update: {
          chat_id?: number
          consented_at?: string
          districts?: string[]
          is_active?: boolean
          unsubscribed_at?: string | null
          username?: string | null
        }
        Relationships: []
      }
      monitor_data: {
        Row: {
          category: string | null
          content: string
          created_at: string
          district_name: string | null
          id?: string | number
          sentiment: string | null
          source: string | null
        }
        Insert: {
          category?: string | null
          content: string
          created_at?: string
          district_name?: string | null
          id?: string | number
          sentiment?: string | null
          source?: string | null
        }
        Update: {
          category?: string | null
          content?: string
          created_at?: string
          district_name?: string | null
          id?: string | number
          sentiment?: string | null
          source?: string | null
        }
        Relationships: []
      }
      metric_update_proposals: {
        Row: {
          auto_approval_reason: string | null
          created_at: string
          detected_at: string
          distinct_source_count: number
          evidence_excerpt: string | null
          id?: string | number
          metric_id: string
          period: string
          previous_value: string | null
          proposed_value: string
          reviewed_at: string | null
          reviewed_by: string | null
          source_name: string
          source_url: string | null
          status: string
          tab_key: string
          unit: string | null
        }
        Insert: {
          auto_approval_reason?: string | null
          created_at?: string
          detected_at?: string
          distinct_source_count?: number
          evidence_excerpt?: string | null
          id?: string | number
          metric_id: string
          period: string
          previous_value?: string | null
          proposed_value: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          source_name: string
          source_url?: string | null
          status?: string
          tab_key: string
          unit?: string | null
        }
        Update: {
          auto_approval_reason?: string | null
          created_at?: string
          detected_at?: string
          distinct_source_count?: number
          evidence_excerpt?: string | null
          id?: string | number
          metric_id?: string
          period?: string
          previous_value?: string | null
          proposed_value?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          source_name?: string
          source_url?: string | null
          status?: string
          tab_key?: string
          unit?: string | null
        }
        Relationships: []
      }
      districts: {
        Row: {
          id: number
          lat: number
          lng: number
          name: string
        }
        Insert: {
          id?: number
          lat: number
          lng: number
          name: string
        }
        Update: {
          id?: number
          lat?: number
          lng?: number
          name?: string
        }
        Relationships: []
      }
      protocol_members: {
        Row: {
          district: string | null
          faks: string
          id: string
          isim: string
          kategori: string
          telefon: string
          unvan: string
          updated_at: string
        }
        Insert: {
          district?: string | null
          faks?: string
          id?: string
          isim: string
          kategori?: string
          telefon?: string
          unvan: string
          updated_at?: string
        }
        Update: {
          district?: string | null
          faks?: string
          id?: string
          isim?: string
          kategori?: string
          telefon?: string
          unvan?: string
          updated_at?: string
        }
        Relationships: []
      }
      protocol_changes: {
        Row: {
          change_type: string
          detail: string
          id: string
          isim_new: string | null
          isim_old: string | null
          scraped_at: string
          unvan: string
        }
        Insert: {
          change_type: string
          detail: string
          id?: string
          isim_new?: string | null
          isim_old?: string | null
          scraped_at?: string
          unvan: string
        }
        Update: {
          change_type?: string
          detail?: string
          id?: string
          isim_new?: string | null
          isim_old?: string | null
          scraped_at?: string
          unvan?: string
        }
        Relationships: []
      }
      // public.protocol_scrape_status — migration 20261128000002_harden_protocol_and_signals
      protocol_scrape_status: {
        Row: {
          id: boolean
          scraped_at: string
          member_count: number
          complete: boolean
          source: string
        }
        Insert: {
          id?: boolean
          scraped_at: string
          member_count: number
          complete: boolean
          source: string
        }
        Update: {
          id?: boolean
          scraped_at?: string
          member_count?: number
          complete?: boolean
          source?: string
        }
        Relationships: []
      }
      civic_entities: {
        Row: {
          canonical_name: string
          distinct_source_count: number
          first_seen_at: string
          id: string
          last_seen_at: string
          metadata: Json | null
          slug: string
          source_origin: string
          status: string
          title_role: string | null
          entity_type: string
        }
        Insert: {
          canonical_name: string
          slug: string
          entity_type: string
          source_origin: string
          status?: string
          title_role?: string | null
          distinct_source_count?: number
          first_seen_at?: string
          last_seen_at?: string
          metadata?: Json | null
          id?: string
        }
        Update: {
          canonical_name?: string
          slug?: string
          entity_type?: string
          source_origin?: string
          status?: string
          title_role?: string | null
          distinct_source_count?: number
          first_seen_at?: string
          last_seen_at?: string
          metadata?: Json | null
          id?: string
        }
        Relationships: []
      }
      civic_entity_relations: {
        Row: {
          evidence_source: string | null
          evidence_title: string | null
          evidence_url: string
          id: string
          observed_at: string
          relation_type: string
          source_entity_id: string
          target_entity_id: string
          tone: string
          topic: string | null
        }
        Insert: {
          evidence_url: string
          id?: string
          observed_at?: string
          relation_type: string
          source_entity_id: string
          target_entity_id: string
          tone?: string
          topic?: string | null
          evidence_title?: string | null
          evidence_source?: string | null
        }
        Update: {
          evidence_url?: string
          observed_at?: string
          relation_type?: string
          source_entity_id?: string
          target_entity_id?: string
          tone?: string
          topic?: string | null
          evidence_title?: string | null
          evidence_source?: string | null
        }
        Relationships: []
      }
    }
    Views: {
      district_pulse: {
        // Son 24 saat ilçe nabzı — 13 ilçe tam kapsam (aktivite yoksa sıfır).
        // 20261128000001_revive_cron_and_district_pulse.sql ile tanımlanır.
        Row: {
          avg_sentiment: number | null
          disaster_count: number
          district: string
          governance_count: number
          infra_count: number
          latest_at: string | null
          negative_count: number
          post_count: number
          positive_count: number
          tourism_count: number
        }
        Relationships: []
      }
    }
    Functions: {
      // KVKK/İYS uyumlu bülten RPC'leri — 20261128000004 migration ile tanımlanır.
      subscribe_newsletter: {
        Args: {
          p_consent_version?: string
          p_districts?: string[]
          p_email: string
        }
        Returns: Json
      }
      unsubscribe_newsletter: {
        Args: { p_token: string }
        Returns: Json
      }
      verify_newsletter_subscription: {
        Args: { p_token: string }
        Returns: Json
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
