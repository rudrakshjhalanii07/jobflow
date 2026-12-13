// Generated from the live schema (Supabase type generator). Do not edit by
// hand: regenerate after each migration (see DEVELOPMENT.md).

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
    PostgrestVersion: "17.1"
  }
  public: {
    Tables: {
      activity_log: {
        Row: {
          action: string
          application_id: string | null
          created_at: string
          details: NonNullable<Json>
          entity_id: string | null
          entity_type: string
          id: string
          job_id: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          action: string
          application_id?: string | null
          created_at?: string
          details?: NonNullable<Json>
          entity_id?: string | null
          entity_type: string
          id?: string
          job_id?: string | null
          user_id: string
        }
        Update: {
          action?: string
          application_id?: string | null
          created_at?: string
          details?: NonNullable<Json>
          entity_id?: string | null
          entity_type?: string
          id?: string
          job_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "activity_log_application_id_fkey"
            columns: ["application_id"]
            isOneToOne: false
            referencedRelation: "applications"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "activity_log_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
        ]
      }
      application_materials: {
        Row: {
          application_id: string | null
          approved_at: string | null
          body: string
          created_at: string
          grounding: Json | null
          id: string
          kind: string
          library_answer_id: string | null
          origin: string
          question: string | null
          status: string
          template_key: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          application_id?: string | null
          approved_at?: string | null
          body?: string
          created_at?: string
          grounding?: Json | null
          id?: string
          kind: string
          library_answer_id?: string | null
          origin?: string
          question?: string | null
          status?: string
          template_key?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          application_id?: string | null
          approved_at?: string | null
          body?: string
          created_at?: string
          grounding?: Json | null
          id?: string
          kind?: string
          library_answer_id?: string | null
          origin?: string
          question?: string | null
          status?: string
          template_key?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "application_materials_application_owner_fk"
            columns: ["application_id", "user_id"]
            isOneToOne: false
            referencedRelation: "applications"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "application_materials_library_owner_fk"
            columns: ["library_answer_id", "user_id"]
            isOneToOne: false
            referencedRelation: "application_materials"
            referencedColumns: ["id", "user_id"]
          },
        ]
      }
      application_statuses: {
        Row: {
          created_at: string
          id: string
          is_closed: boolean
          label: string
          position: number
          system_key: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          is_closed?: boolean
          label: string
          position?: number
          system_key?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          is_closed?: boolean
          label?: string
          position?: number
          system_key?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      application_submissions: {
        Row: {
          application_id: string
          ats: string
          captured_at: string
          created_at: string
          fields: NonNullable<Json>
          id: string
          left_for_you: NonNullable<Json>
          material_ids: string[]
          page_url: string
          resume_id: string | null
          screenshot_path: string | null
          trigger: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          application_id: string
          ats: string
          captured_at?: string
          created_at?: string
          fields?: NonNullable<Json>
          id?: string
          left_for_you?: NonNullable<Json>
          material_ids?: string[]
          page_url: string
          resume_id?: string | null
          screenshot_path?: string | null
          trigger: string
          user_id: string
        }
        Update: {
          application_id?: string
          ats?: string
          captured_at?: string
          created_at?: string
          fields?: NonNullable<Json>
          id?: string
          left_for_you?: NonNullable<Json>
          material_ids?: string[]
          page_url?: string
          resume_id?: string | null
          screenshot_path?: string | null
          trigger?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "application_submissions_application_owner_fk"
            columns: ["application_id", "user_id"]
            isOneToOne: false
            referencedRelation: "applications"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "application_submissions_resume_owner_fk"
            columns: ["resume_id", "user_id"]
            isOneToOne: false
            referencedRelation: "resumes"
            referencedColumns: ["id", "user_id"]
          },
        ]
      }
      applications: {
        Row: {
          agency_company_id: string | null
          applied_at: string | null
          channel: string | null
          company_id: string | null
          cover_letter: string | null
          created_at: string
          employer_disclosed: boolean
          id: string
          job_id: string
          next_follow_up_at: string | null
          next_interview_at: string | null
          notes: string | null
          recruiter_contact_id: string | null
          resume_id: string | null
          resume_version: string | null
          salary_expectation: string | null
          status_changed_at: string
          status_id: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          agency_company_id?: string | null
          applied_at?: string | null
          channel?: string | null
          company_id?: string | null
          cover_letter?: string | null
          created_at?: string
          employer_disclosed?: boolean
          id?: string
          job_id: string
          next_follow_up_at?: string | null
          next_interview_at?: string | null
          notes?: string | null
          recruiter_contact_id?: string | null
          resume_id?: string | null
          resume_version?: string | null
          salary_expectation?: string | null
          status_changed_at?: string
          status_id: string
          updated_at?: string
          user_id: string
        }
        Update: {
          agency_company_id?: string | null
          applied_at?: string | null
          channel?: string | null
          company_id?: string | null
          cover_letter?: string | null
          created_at?: string
          employer_disclosed?: boolean
          id?: string
          job_id?: string
          next_follow_up_at?: string | null
          next_interview_at?: string | null
          notes?: string | null
          recruiter_contact_id?: string | null
          resume_id?: string | null
          resume_version?: string | null
          salary_expectation?: string | null
          status_changed_at?: string
          status_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "applications_agency_owner_fk"
            columns: ["agency_company_id", "user_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "applications_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "applications_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: true
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "applications_job_owner_fk"
            columns: ["job_id", "user_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "applications_recruiter_owner_fk"
            columns: ["recruiter_contact_id", "user_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "applications_resume_owner_fk"
            columns: ["resume_id", "user_id"]
            isOneToOne: false
            referencedRelation: "resumes"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "applications_status_fk"
            columns: ["status_id", "user_id"]
            isOneToOne: false
            referencedRelation: "application_statuses"
            referencedColumns: ["id", "user_id"]
          },
        ]
      }
      companies: {
        Row: {
          created_at: string
          domain: string | null
          employee_range: string | null
          funding_stage: string | null
          id: string
          industry: string | null
          location: string | null
          name: string
          normalized_name: string
          notes: string | null
          updated_at: string
          user_id: string
          website: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          domain?: string | null
          employee_range?: string | null
          funding_stage?: string | null
          id?: string
          industry?: string | null
          location?: string | null
          name: string
          normalized_name: string
          notes?: string | null
          updated_at?: string
          user_id: string
          website?: string | null
        }
        Update: {
          created_at?: string
          domain?: string | null
          employee_range?: string | null
          funding_stage?: string | null
          id?: string
          industry?: string | null
          location?: string | null
          name?: string
          normalized_name?: string
          notes?: string | null
          updated_at?: string
          user_id?: string
          website?: string | null
        }
        Relationships: []
      }
      company_leads: {
        Row: {
          ats_keys: string[]
          attempts: number
          board_keys: string[]
          contacts: NonNullable<Json>
          created_at: string
          domain: string | null
          evidence: NonNullable<Json>
          first_seen_at: string
          id: string
          last_checked_at: string | null
          last_seen_at: string
          name: string
          next_check_at: string | null
          normalized_name: string
          resolution: Json | null
          status: string
          updated_at: string
          user_id: string
          website: string | null
        }
        ComputedFields: never
        Insert: {
          ats_keys?: string[]
          attempts?: number
          board_keys?: string[]
          contacts?: NonNullable<Json>
          created_at?: string
          domain?: string | null
          evidence?: NonNullable<Json>
          first_seen_at?: string
          id?: string
          last_checked_at?: string | null
          last_seen_at?: string
          name: string
          next_check_at?: string | null
          normalized_name: string
          resolution?: Json | null
          status?: string
          updated_at?: string
          user_id: string
          website?: string | null
        }
        Update: {
          ats_keys?: string[]
          attempts?: number
          board_keys?: string[]
          contacts?: NonNullable<Json>
          created_at?: string
          domain?: string | null
          evidence?: NonNullable<Json>
          first_seen_at?: string
          id?: string
          last_checked_at?: string | null
          last_seen_at?: string
          name?: string
          next_check_at?: string | null
          normalized_name?: string
          resolution?: Json | null
          status?: string
          updated_at?: string
          user_id?: string
          website?: string | null
        }
        Relationships: []
      }
      contacts: {
        Row: {
          company_id: string | null
          created_at: string
          designation: string | null
          email: string | null
          email_source: string | null
          id: string
          linkedin_url: string | null
          name: string
          notes: string | null
          role: string | null
          source: string | null
          updated_at: string
          user_id: string
          verification_status: string
        }
        ComputedFields: never
        Insert: {
          company_id?: string | null
          created_at?: string
          designation?: string | null
          email?: string | null
          email_source?: string | null
          id?: string
          linkedin_url?: string | null
          name: string
          notes?: string | null
          role?: string | null
          source?: string | null
          updated_at?: string
          user_id: string
          verification_status?: string
        }
        Update: {
          company_id?: string | null
          created_at?: string
          designation?: string | null
          email?: string | null
          email_source?: string | null
          id?: string
          linkedin_url?: string | null
          name?: string
          notes?: string | null
          role?: string | null
          source?: string | null
          updated_at?: string
          user_id?: string
          verification_status?: string
        }
        Relationships: [
          {
            foreignKeyName: "contacts_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      experience_entries: {
        Row: {
          created_at: string
          end_date: string | null
          highlights: string[]
          id: string
          is_current: boolean
          kind: string
          location: string | null
          organization: string | null
          position: number
          start_date: string | null
          summary: string | null
          technologies: string[]
          title: string
          updated_at: string
          url: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          end_date?: string | null
          highlights?: string[]
          id?: string
          is_current?: boolean
          kind: string
          location?: string | null
          organization?: string | null
          position?: number
          start_date?: string | null
          summary?: string | null
          technologies?: string[]
          title: string
          updated_at?: string
          url?: string | null
          user_id: string
        }
        Update: {
          created_at?: string
          end_date?: string | null
          highlights?: string[]
          id?: string
          is_current?: boolean
          kind?: string
          location?: string | null
          organization?: string | null
          position?: number
          start_date?: string | null
          summary?: string | null
          technologies?: string[]
          title?: string
          updated_at?: string
          url?: string | null
          user_id?: string
        }
        Relationships: []
      }
      follow_up_reminders: {
        Row: {
          application_id: string | null
          completed_at: string | null
          created_at: string
          due_at: string
          id: string
          kind: string
          note: string | null
          notified_at: string | null
          outreach_id: string | null
          status: string
          title: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          application_id?: string | null
          completed_at?: string | null
          created_at?: string
          due_at: string
          id?: string
          kind: string
          note?: string | null
          notified_at?: string | null
          outreach_id?: string | null
          status?: string
          title: string
          updated_at?: string
          user_id: string
        }
        Update: {
          application_id?: string | null
          completed_at?: string | null
          created_at?: string
          due_at?: string
          id?: string
          kind?: string
          note?: string | null
          notified_at?: string | null
          outreach_id?: string | null
          status?: string
          title?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "follow_up_reminders_application_id_fkey"
            columns: ["application_id"]
            isOneToOne: false
            referencedRelation: "applications"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "follow_up_reminders_application_owner_fk"
            columns: ["application_id", "user_id"]
            isOneToOne: false
            referencedRelation: "applications"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "follow_up_reminders_outreach_id_fkey"
            columns: ["outreach_id"]
            isOneToOne: false
            referencedRelation: "outreach"
            referencedColumns: ["id"]
          },
        ]
      }
      interview_prep: {
        Row: {
          application_id: string
          created_at: string
          notes: string | null
          questions_to_ask: string | null
          research: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          application_id: string
          created_at?: string
          notes?: string | null
          questions_to_ask?: string | null
          research?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          application_id?: string
          created_at?: string
          notes?: string | null
          questions_to_ask?: string | null
          research?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "interview_prep_application_owner_fk"
            columns: ["application_id", "user_id"]
            isOneToOne: false
            referencedRelation: "applications"
            referencedColumns: ["id", "user_id"]
          },
        ]
      }
      job_eligibility: {
        Row: {
          computed_at: string
          job_id: string
          reasons: string[]
          route: string | null
          rule_version: number
          signals: NonNullable<Json>
          user_id: string
          verdict: string
        }
        ComputedFields: never
        Insert: {
          computed_at?: string
          job_id: string
          reasons?: string[]
          route?: string | null
          rule_version: number
          signals?: NonNullable<Json>
          user_id: string
          verdict: string
        }
        Update: {
          computed_at?: string
          job_id?: string
          reasons?: string[]
          route?: string | null
          rule_version?: number
          signals?: NonNullable<Json>
          user_id?: string
          verdict?: string
        }
        Relationships: [
          {
            foreignKeyName: "job_eligibility_job_id_user_id_fkey"
            columns: ["job_id", "user_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id", "user_id"]
          },
        ]
      }
      job_matches: {
        Row: {
          computed_at: string
          excluded_hits: string[]
          job_id: string
          matched_core: string[]
          matched_learning: string[]
          matched_secondary: string[]
          missing: string[]
          reasons: string[]
          relevance: string
          rule_version: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          computed_at?: string
          excluded_hits?: string[]
          job_id: string
          matched_core?: string[]
          matched_learning?: string[]
          matched_secondary?: string[]
          missing?: string[]
          reasons?: string[]
          relevance: string
          rule_version: number
          user_id: string
        }
        Update: {
          computed_at?: string
          excluded_hits?: string[]
          job_id?: string
          matched_core?: string[]
          matched_learning?: string[]
          matched_secondary?: string[]
          missing?: string[]
          reasons?: string[]
          relevance?: string
          rule_version?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "job_matches_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: true
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
        ]
      }
      job_sightings: {
        Row: {
          created_at: string
          external_id: string | null
          id: string
          job_id: string
          seen_at: string
          source: string
          source_run_id: string | null
          url: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          external_id?: string | null
          id?: string
          job_id: string
          seen_at?: string
          source: string
          source_run_id?: string | null
          url?: string | null
          user_id: string
        }
        Update: {
          created_at?: string
          external_id?: string | null
          id?: string
          job_id?: string
          seen_at?: string
          source?: string
          source_run_id?: string | null
          url?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "job_sightings_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_sightings_source_run_fk"
            columns: ["source_run_id"]
            isOneToOne: false
            referencedRelation: "source_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      job_technologies: {
        Row: {
          created_at: string
          in_title: boolean
          job_id: string
          mentions: number
          optional: boolean
          tech_slug: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          in_title?: boolean
          job_id: string
          mentions?: number
          optional?: boolean
          tech_slug: string
          user_id: string
        }
        Update: {
          created_at?: string
          in_title?: boolean
          job_id?: string
          mentions?: number
          optional?: boolean
          tech_slug?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "job_technologies_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
        ]
      }
      jobs: {
        Row: {
          apply_url: string | null
          canonical_url: string | null
          closed_at: string | null
          company_id: string | null
          company_name: string
          created_at: string
          description: string | null
          description_html: string | null
          effective_eligibility: string | null
          effective_relevance: string | null
          eligibility: string | null
          eligibility_override: string | null
          eligibility_route: string | null
          employment_type: string | null
          experience_max: number | null
          experience_min: number | null
          expires_at: string | null
          external_id: string | null
          fingerprint: string
          first_seen_at: string
          id: string
          last_seen_at: string
          location: string | null
          notes: string | null
          published_at: string | null
          raw: Json | null
          relevance: string | null
          relevance_override: string | null
          relevance_rank: number | null
          salary_currency: string | null
          salary_max: number | null
          salary_min: number | null
          salary_period: string | null
          source: string
          source_metadata: NonNullable<Json>
          source_url: string | null
          submitted_via: string | null
          title: string
          triage_status: string
          updated_at: string
          user_id: string
          workplace_type: string | null
        }
        ComputedFields: never
        Insert: {
          apply_url?: string | null
          canonical_url?: string | null
          closed_at?: string | null
          company_id?: string | null
          company_name: string
          created_at?: string
          description?: string | null
          description_html?: string | null
          effective_eligibility?: never
          effective_relevance?: never
          eligibility?: string | null
          eligibility_override?: string | null
          eligibility_route?: string | null
          employment_type?: string | null
          experience_max?: number | null
          experience_min?: number | null
          expires_at?: string | null
          external_id?: string | null
          fingerprint: string
          first_seen_at?: string
          id?: string
          last_seen_at?: string
          location?: string | null
          notes?: string | null
          published_at?: string | null
          raw?: Json | null
          relevance?: string | null
          relevance_override?: string | null
          relevance_rank?: never
          salary_currency?: string | null
          salary_max?: number | null
          salary_min?: number | null
          salary_period?: string | null
          source: string
          source_metadata?: NonNullable<Json>
          source_url?: string | null
          submitted_via?: string | null
          title: string
          triage_status?: string
          updated_at?: string
          user_id: string
          workplace_type?: string | null
        }
        Update: {
          apply_url?: string | null
          canonical_url?: string | null
          closed_at?: string | null
          company_id?: string | null
          company_name?: string
          created_at?: string
          description?: string | null
          description_html?: string | null
          effective_eligibility?: never
          effective_relevance?: never
          eligibility?: string | null
          eligibility_override?: string | null
          eligibility_route?: string | null
          employment_type?: string | null
          experience_max?: number | null
          experience_min?: number | null
          expires_at?: string | null
          external_id?: string | null
          fingerprint?: string
          first_seen_at?: string
          id?: string
          last_seen_at?: string
          location?: string | null
          notes?: string | null
          published_at?: string | null
          raw?: Json | null
          relevance?: string | null
          relevance_override?: string | null
          relevance_rank?: never
          salary_currency?: string | null
          salary_max?: number | null
          salary_min?: number | null
          salary_period?: string | null
          source?: string
          source_metadata?: NonNullable<Json>
          source_url?: string | null
          submitted_via?: string | null
          title?: string
          triage_status?: string
          updated_at?: string
          user_id?: string
          workplace_type?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "jobs_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      mail_messages: {
        Row: {
          application_id: string | null
          contact_id: string | null
          created_at: string
          decided_at: string | null
          from_email: string
          from_name: string | null
          gmail_message_id: string
          gmail_thread_id: string
          id: string
          kind: string
          match: NonNullable<Json>
          outreach_id: string | null
          received_at: string
          snippet: string
          subject: string
          suggested_status_key: string | null
          suggestion_state: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          application_id?: string | null
          contact_id?: string | null
          created_at?: string
          decided_at?: string | null
          from_email: string
          from_name?: string | null
          gmail_message_id: string
          gmail_thread_id: string
          id?: string
          kind: string
          match?: NonNullable<Json>
          outreach_id?: string | null
          received_at: string
          snippet?: string
          subject?: string
          suggested_status_key?: string | null
          suggestion_state?: string
          user_id: string
        }
        Update: {
          application_id?: string | null
          contact_id?: string | null
          created_at?: string
          decided_at?: string | null
          from_email?: string
          from_name?: string | null
          gmail_message_id?: string
          gmail_thread_id?: string
          id?: string
          kind?: string
          match?: NonNullable<Json>
          outreach_id?: string | null
          received_at?: string
          snippet?: string
          subject?: string
          suggested_status_key?: string | null
          suggestion_state?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "mail_messages_application_owner_fk"
            columns: ["application_id", "user_id"]
            isOneToOne: false
            referencedRelation: "applications"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "mail_messages_contact_owner_fk"
            columns: ["contact_id", "user_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "mail_messages_outreach_owner_fk"
            columns: ["outreach_id", "user_id"]
            isOneToOne: false
            referencedRelation: "outreach"
            referencedColumns: ["id", "user_id"]
          },
        ]
      }
      offers: {
        Row: {
          application_id: string
          base_amount: number
          base_period: string
          benefits: string | null
          bonus_amount: number | null
          created_at: string
          currency: string
          decision_deadline: string | null
          employment_type: string | null
          equity_annual_value: number | null
          equity_summary: string | null
          id: string
          location: string | null
          notes: string | null
          received_on: string
          signing_bonus: number | null
          start_date: string | null
          status: string
          updated_at: string
          user_id: string
          workplace_type: string | null
        }
        ComputedFields: never
        Insert: {
          application_id: string
          base_amount: number
          base_period?: string
          benefits?: string | null
          bonus_amount?: number | null
          created_at?: string
          currency: string
          decision_deadline?: string | null
          employment_type?: string | null
          equity_annual_value?: number | null
          equity_summary?: string | null
          id?: string
          location?: string | null
          notes?: string | null
          received_on?: string
          signing_bonus?: number | null
          start_date?: string | null
          status?: string
          updated_at?: string
          user_id: string
          workplace_type?: string | null
        }
        Update: {
          application_id?: string
          base_amount?: number
          base_period?: string
          benefits?: string | null
          bonus_amount?: number | null
          created_at?: string
          currency?: string
          decision_deadline?: string | null
          employment_type?: string | null
          equity_annual_value?: number | null
          equity_summary?: string | null
          id?: string
          location?: string | null
          notes?: string | null
          received_on?: string
          signing_bonus?: number | null
          start_date?: string | null
          status?: string
          updated_at?: string
          user_id?: string
          workplace_type?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "offers_application_owner_fk"
            columns: ["application_id", "user_id"]
            isOneToOne: false
            referencedRelation: "applications"
            referencedColumns: ["id", "user_id"]
          },
        ]
      }
      outreach: {
        Row: {
          application_id: string | null
          approved_at: string | null
          body: string
          channel: string
          company_id: string | null
          contact_id: string | null
          created_at: string
          draft_requested_at: string | null
          gmail_draft_created_at: string | null
          gmail_draft_id: string | null
          gmail_thread_id: string | null
          grounding: Json | null
          id: string
          kind: string
          replied_at: string | null
          sent_at: string | null
          status: string
          subject: string | null
          template_key: string | null
          to_email: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          application_id?: string | null
          approved_at?: string | null
          body?: string
          channel: string
          company_id?: string | null
          contact_id?: string | null
          created_at?: string
          draft_requested_at?: string | null
          gmail_draft_created_at?: string | null
          gmail_draft_id?: string | null
          gmail_thread_id?: string | null
          grounding?: Json | null
          id?: string
          kind: string
          replied_at?: string | null
          sent_at?: string | null
          status?: string
          subject?: string | null
          template_key?: string | null
          to_email?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          application_id?: string | null
          approved_at?: string | null
          body?: string
          channel?: string
          company_id?: string | null
          contact_id?: string | null
          created_at?: string
          draft_requested_at?: string | null
          gmail_draft_created_at?: string | null
          gmail_draft_id?: string | null
          gmail_thread_id?: string | null
          grounding?: Json | null
          id?: string
          kind?: string
          replied_at?: string | null
          sent_at?: string | null
          status?: string
          subject?: string | null
          template_key?: string | null
          to_email?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "outreach_application_id_fkey"
            columns: ["application_id"]
            isOneToOne: false
            referencedRelation: "applications"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "outreach_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "outreach_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
        ]
      }
      profile_technologies: {
        Row: {
          category: string
          created_at: string
          custom_aliases: string[]
          custom_label: string | null
          id: string
          tech_slug: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          category: string
          created_at?: string
          custom_aliases?: string[]
          custom_label?: string | null
          id?: string
          tech_slug: string
          updated_at?: string
          user_id: string
        }
        Update: {
          category?: string
          created_at?: string
          custom_aliases?: string[]
          custom_label?: string | null
          id?: string
          tech_slug?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      profiles: {
        Row: {
          accepts_contractor: boolean
          contact_email: string | null
          created_at: string
          employment_types: string[]
          follow_up_settings: NonNullable<Json>
          full_name: string | null
          github_url: string | null
          headline: string | null
          home_city: string | null
          id: string
          is_test_account: boolean
          linkedin_url: string | null
          location: string | null
          match_settings: NonNullable<Json>
          needs_sponsorship_elsewhere: boolean | null
          onboarded_at: string | null
          phone: string | null
          portfolio_url: string | null
          preferred_locations: string[]
          relocation: string | null
          residence_country: string | null
          salary_currency: string | null
          salary_min: number | null
          salary_period: string | null
          summary: string | null
          target_roles: string[]
          timezone: string | null
          updated_at: string
          work_authorized_countries: string[]
          workplace_types: string[]
          years_experience: number | null
        }
        ComputedFields: never
        Insert: {
          accepts_contractor?: boolean
          contact_email?: string | null
          created_at?: string
          employment_types?: string[]
          follow_up_settings?: NonNullable<Json>
          full_name?: string | null
          github_url?: string | null
          headline?: string | null
          home_city?: string | null
          id: string
          is_test_account?: boolean
          linkedin_url?: string | null
          location?: string | null
          match_settings?: NonNullable<Json>
          needs_sponsorship_elsewhere?: boolean | null
          onboarded_at?: string | null
          phone?: string | null
          portfolio_url?: string | null
          preferred_locations?: string[]
          relocation?: string | null
          residence_country?: string | null
          salary_currency?: string | null
          salary_min?: number | null
          salary_period?: string | null
          summary?: string | null
          target_roles?: string[]
          timezone?: string | null
          updated_at?: string
          work_authorized_countries?: string[]
          workplace_types?: string[]
          years_experience?: number | null
        }
        Update: {
          accepts_contractor?: boolean
          contact_email?: string | null
          created_at?: string
          employment_types?: string[]
          follow_up_settings?: NonNullable<Json>
          full_name?: string | null
          github_url?: string | null
          headline?: string | null
          home_city?: string | null
          id?: string
          is_test_account?: boolean
          linkedin_url?: string | null
          location?: string | null
          match_settings?: NonNullable<Json>
          needs_sponsorship_elsewhere?: boolean | null
          onboarded_at?: string | null
          phone?: string | null
          portfolio_url?: string | null
          preferred_locations?: string[]
          relocation?: string | null
          residence_country?: string | null
          salary_currency?: string | null
          salary_min?: number | null
          salary_period?: string | null
          summary?: string | null
          target_roles?: string[]
          timezone?: string | null
          updated_at?: string
          work_authorized_countries?: string[]
          workplace_types?: string[]
          years_experience?: number | null
        }
        Relationships: []
      }
      resumes: {
        Row: {
          application_id: string | null
          approved_at: string | null
          base_resume_id: string | null
          content: NonNullable<Json>
          created_at: string
          file_name: string | null
          file_path: string | null
          file_size: number | null
          file_uploaded_at: string | null
          grounding: Json | null
          id: string
          kind: string
          name: string
          status: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          application_id?: string | null
          approved_at?: string | null
          base_resume_id?: string | null
          content?: NonNullable<Json>
          created_at?: string
          file_name?: string | null
          file_path?: string | null
          file_size?: number | null
          file_uploaded_at?: string | null
          grounding?: Json | null
          id?: string
          kind: string
          name: string
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          application_id?: string | null
          approved_at?: string | null
          base_resume_id?: string | null
          content?: NonNullable<Json>
          created_at?: string
          file_name?: string | null
          file_path?: string | null
          file_size?: number | null
          file_uploaded_at?: string | null
          grounding?: Json | null
          id?: string
          kind?: string
          name?: string
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "resumes_application_owner_fk"
            columns: ["application_id", "user_id"]
            isOneToOne: false
            referencedRelation: "applications"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "resumes_base_owner_fk"
            columns: ["base_resume_id", "user_id"]
            isOneToOne: false
            referencedRelation: "resumes"
            referencedColumns: ["id", "user_id"]
          },
        ]
      }
      screened_postings: {
        Row: {
          canonical_url: string | null
          company_name: string
          eligibility: string | null
          external_id: string
          first_seen_at: string
          id: string
          last_seen_at: string
          location: string | null
          reasons: string[]
          relevance: string | null
          screen_key: string
          screened_at: string
          source: string
          source_config_id: string | null
          title: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          canonical_url?: string | null
          company_name: string
          eligibility?: string | null
          external_id: string
          first_seen_at?: string
          id?: string
          last_seen_at?: string
          location?: string | null
          reasons?: string[]
          relevance?: string | null
          screen_key: string
          screened_at?: string
          source: string
          source_config_id?: string | null
          title: string
          user_id: string
        }
        Update: {
          canonical_url?: string | null
          company_name?: string
          eligibility?: string | null
          external_id?: string
          first_seen_at?: string
          id?: string
          last_seen_at?: string
          location?: string | null
          reasons?: string[]
          relevance?: string | null
          screen_key?: string
          screened_at?: string
          source?: string
          source_config_id?: string | null
          title?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "screened_postings_source_config_id_fkey"
            columns: ["source_config_id"]
            isOneToOne: false
            referencedRelation: "source_configs"
            referencedColumns: ["id"]
          },
        ]
      }
      source_configs: {
        Row: {
          board_key: string | null
          company_id: string | null
          confidence: string | null
          config: NonNullable<Json>
          created_at: string
          discovered_via: Json | null
          enabled: boolean
          id: string
          last_run_at: string | null
          last_status: string | null
          last_yield_at: string | null
          name: string
          next_run_at: string | null
          source_type: string
          stats: NonNullable<Json>
          status: string
          updated_at: string
          user_id: string
          verified_at: string | null
        }
        ComputedFields: never
        Insert: {
          board_key?: string | null
          company_id?: string | null
          confidence?: string | null
          config?: NonNullable<Json>
          created_at?: string
          discovered_via?: Json | null
          enabled?: boolean
          id?: string
          last_run_at?: string | null
          last_status?: string | null
          last_yield_at?: string | null
          name: string
          next_run_at?: string | null
          source_type: string
          stats?: NonNullable<Json>
          status?: string
          updated_at?: string
          user_id: string
          verified_at?: string | null
        }
        Update: {
          board_key?: string | null
          company_id?: string | null
          confidence?: string | null
          config?: NonNullable<Json>
          created_at?: string
          discovered_via?: Json | null
          enabled?: boolean
          id?: string
          last_run_at?: string | null
          last_status?: string | null
          last_yield_at?: string | null
          name?: string
          next_run_at?: string | null
          source_type?: string
          stats?: NonNullable<Json>
          status?: string
          updated_at?: string
          user_id?: string
          verified_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "source_configs_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      source_runs: {
        Row: {
          created_at: string
          duplicate_count: number
          error_count: number
          errors: NonNullable<Json>
          fetched_count: number
          finished_at: string | null
          id: string
          idempotency_key: string | null
          inserted_count: number
          source_config_id: string | null
          source_type: string
          started_at: string
          status: string
          trigger: string
          updated_count: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          duplicate_count?: number
          error_count?: number
          errors?: NonNullable<Json>
          fetched_count?: number
          finished_at?: string | null
          id?: string
          idempotency_key?: string | null
          inserted_count?: number
          source_config_id?: string | null
          source_type: string
          started_at?: string
          status?: string
          trigger?: string
          updated_count?: number
          user_id: string
        }
        Update: {
          created_at?: string
          duplicate_count?: number
          error_count?: number
          errors?: NonNullable<Json>
          fetched_count?: number
          finished_at?: string | null
          id?: string
          idempotency_key?: string | null
          inserted_count?: number
          source_config_id?: string | null
          source_type?: string
          started_at?: string
          status?: string
          trigger?: string
          updated_count?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "source_runs_source_config_id_fkey"
            columns: ["source_config_id"]
            isOneToOne: false
            referencedRelation: "source_configs"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      seed_application_statuses: { Args: { uid: string }; Returns: undefined }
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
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
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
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
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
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
