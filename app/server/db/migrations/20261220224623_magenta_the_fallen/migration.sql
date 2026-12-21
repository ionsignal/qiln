CREATE TYPE "ssh_access_block_reason" AS ENUM('capsule_created', 'capsule_stop', 'snapshot_create', 'capsule_destroy', 'admin_revoked', 'policy_failure');--> statement-breakpoint
CREATE TYPE "ssh_access_state" AS ENUM('blocked', 'enabled');--> statement-breakpoint
CREATE TYPE "ssh_grant_status" AS ENUM('active', 'revoked');--> statement-breakpoint
CREATE TYPE "ssh_public_key_algorithm" AS ENUM('ssh-ed25519', 'ssh-rsa', 'ecdsa-sha2-nistp256', 'ecdsa-sha2-nistp384', 'ecdsa-sha2-nistp521');--> statement-breakpoint
CREATE TYPE "ssh_public_key_status" AS ENUM('active', 'revoked');--> statement-breakpoint
CREATE TYPE "ssh_relay_status" AS ENUM('opening', 'active', 'closing', 'closed');--> statement-breakpoint
CREATE TYPE "ssh_ticket_status" AS ENUM('issued', 'redeemed', 'revoked');--> statement-breakpoint
CREATE TYPE "capsule_actor_type" AS ENUM('user');--> statement-breakpoint
CREATE TYPE "capsule_destroy_resource_status" AS ENUM('planned', 'deleting', 'absent', 'deleted', 'unresolved');--> statement-breakpoint
CREATE TYPE "capsule_lifecycle_status" AS ENUM('provisioning', 'active', 'destroying', 'destroyed', 'creation_failed', 'cleanup_required');--> statement-breakpoint
CREATE TYPE "capsule_operation_status" AS ENUM('accepted', 'running', 'completed', 'failed', 'cleanup_required');--> statement-breakpoint
CREATE TYPE "capsule_operation_step_status" AS ENUM('pending', 'running', 'completed', 'failed');--> statement-breakpoint
CREATE TYPE "capsule_operation_type" AS ENUM('create', 'destroy', 'snapshot_create', 'start', 'stop');--> statement-breakpoint
CREATE TYPE "capsule_preview_status" AS ENUM('inactive', 'applying', 'verifying', 'active', 'degraded', 'removing', 'cleanup_required');--> statement-breakpoint
CREATE TYPE "capsule_resource_cleanup_policy" AS ENUM('delete_with_capsule', 'retain', 'external');--> statement-breakpoint
CREATE TYPE "capsule_resource_status" AS ENUM('planned', 'creating', 'created', 'deleting', 'deleted', 'adopted', 'missing', 'error');--> statement-breakpoint
CREATE TYPE "capsule_resource_type" AS ENUM('incus_project', 'incus_instance', 'zfs_volume', 'bind_mount', 'provisioning_file');--> statement-breakpoint
CREATE TYPE "capsule_runtime_status" AS ENUM('offline', 'starting', 'online', 'stopping', 'snapshotting', 'error');--> statement-breakpoint
CREATE TYPE "capsule_seed_role" AS ENUM('builder', 'waiter', 'hit');--> statement-breakpoint
CREATE TYPE "capsule_snapshot_create_resource_status" AS ENUM('planned', 'creating', 'created', 'deleting', 'deleted', 'missing', 'error');--> statement-breakpoint
CREATE TYPE "capsule_snapshot_resource_kind" AS ENUM('custom_volume_snapshot');--> statement-breakpoint
CREATE TYPE "capsule_snapshot_resource_provider" AS ENUM('incus');--> statement-breakpoint
CREATE TYPE "seed_build_status" AS ENUM('building', 'publishing', 'ready', 'failed', 'cleanup_required');--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" text PRIMARY KEY,
	"user_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"username" text NOT NULL UNIQUE,
	"email" text NOT NULL UNIQUE,
	"password" text NOT NULL,
	"avatar" text DEFAULT 'default' NOT NULL,
	"is_admin" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ssh_capsule_access" (
	"capsule_id" uuid PRIMARY KEY,
	"state" "ssh_access_state" DEFAULT 'blocked'::"ssh_access_state" NOT NULL,
	"block_reason" "ssh_access_block_reason",
	"enabled_at" timestamp(3) with time zone,
	"blocked_at" timestamp(3) with time zone,
	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ssh_capsule_access_state_check" CHECK ((
          (
            "state" = 'enabled'
            AND "block_reason" IS NULL
            AND "enabled_at" IS NOT NULL
          )
          OR
          (
            "state" = 'blocked'
            AND "block_reason" IS NOT NULL
            AND "blocked_at" IS NOT NULL
          )
        )),
	CONSTRAINT "ssh_capsule_access_timestamp_check" CHECK ((
          "enabled_at" IS NULL
          OR "enabled_at" >= "created_at"
        )
        AND
        (
          "blocked_at" IS NULL
          OR "blocked_at" >= "created_at"
        ))
);
--> statement-breakpoint
CREATE TABLE "ssh_capsule_grants" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"public_key_id" uuid NOT NULL,
	"key_owner_user_id" uuid NOT NULL,
	"capsule_owner_user_id" uuid NOT NULL,
	"capsule_id" uuid NOT NULL,
	"bound_by_admin_user_id" uuid NOT NULL,
	"revoked_by_user_id" uuid,
	"status" "ssh_grant_status" DEFAULT 'active'::"ssh_grant_status" NOT NULL,
	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp(3) with time zone,
	CONSTRAINT "ssh_capsule_grants_state_check" CHECK ((
          (
            "status" = 'active'
            AND "revoked_at" IS NULL
            AND "revoked_by_user_id" IS NULL
          )
          OR
          (
            "status" = 'revoked'
            AND "revoked_at" IS NOT NULL
          )
        )),
	CONSTRAINT "ssh_capsule_grants_timestamp_check" CHECK ("revoked_at" IS NULL OR "revoked_at" >= "created_at")
);
--> statement-breakpoint
CREATE TABLE "ssh_public_keys" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"owner_user_id" uuid NOT NULL,
	"algorithm" "ssh_public_key_algorithm" NOT NULL,
	"public_key_blob" text NOT NULL,
	"fingerprint" text NOT NULL,
	"label" text,
	"status" "ssh_public_key_status" DEFAULT 'active'::"ssh_public_key_status" NOT NULL,
	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp(3) with time zone,
	CONSTRAINT "ssh_public_keys_state_check" CHECK ((
          (
            "status" = 'active'
            AND "revoked_at" IS NULL
          )
          OR
          (
            "status" = 'revoked'
            AND "revoked_at" IS NOT NULL
          )
        )),
	CONSTRAINT "ssh_public_keys_fingerprint_check" CHECK ("fingerprint" ~ '^SHA256:[A-Za-z0-9+/]{43}$'),
	CONSTRAINT "ssh_public_keys_blob_check" CHECK (length("public_key_blob") BETWEEN 1 AND 16384),
	CONSTRAINT "ssh_public_keys_label_check" CHECK ((
          "label" IS NULL
          OR (
            length(btrim("label")) BETWEEN 1 AND 128
            AND "label" = btrim("label")
            AND "label" !~ '[[:cntrl:]]'
          )
        ))
);
--> statement-breakpoint
CREATE TABLE "ssh_relays" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"ticket_id" uuid NOT NULL,
	"public_key_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"capsule_id" uuid NOT NULL,
	"gateway_instance_id" text NOT NULL,
	"status" "ssh_relay_status" DEFAULT 'opening'::"ssh_relay_status" NOT NULL,
	"opened_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"activated_at" timestamp(3) with time zone,
	"closing_at" timestamp(3) with time zone,
	"closed_at" timestamp(3) with time zone,
	"closure_reason" text,
	CONSTRAINT "ssh_relays_gateway_instance_check" CHECK ((
          length(btrim("gateway_instance_id")) BETWEEN 1 AND 128
          AND "gateway_instance_id" = btrim("gateway_instance_id")
          AND "gateway_instance_id" !~ '[[:cntrl:]]'
        )),
	CONSTRAINT "ssh_relays_closure_reason_check" CHECK ((
          "closure_reason" IS NULL
          OR (
            length(btrim("closure_reason")) BETWEEN 1 AND 128
            AND "closure_reason" = btrim("closure_reason")
            AND "closure_reason" !~ '[[:cntrl:]]'
          )
        )),
	CONSTRAINT "ssh_relays_state_check" CHECK ((
          (
            "status" = 'opening'
            AND "activated_at" IS NULL
            AND "closing_at" IS NULL
            AND "closed_at" IS NULL
            AND "closure_reason" IS NULL
          )
          OR
          (
            "status" = 'active'
            AND "activated_at" IS NOT NULL
            AND "closing_at" IS NULL
            AND "closed_at" IS NULL
            AND "closure_reason" IS NULL
          )
          OR
          (
            "status" = 'closing'
            AND "closing_at" IS NOT NULL
            AND "closed_at" IS NULL
            AND "closure_reason" IS NOT NULL
          )
          OR
          (
            "status" = 'closed'
            AND "closing_at" IS NOT NULL
            AND "closed_at" IS NOT NULL
            AND "closure_reason" IS NOT NULL
          )
        )),
	CONSTRAINT "ssh_relays_timestamp_check" CHECK ((
          "activated_at" IS NULL
          OR "activated_at" >= "opened_at"
        )
        AND
        (
          "closing_at" IS NULL
          OR "closing_at" >= "opened_at"
        )
        AND
        (
          "closed_at" IS NULL
          OR (
            "closing_at" IS NOT NULL
            AND "closed_at" >= "closing_at"
          )
        ))
);
--> statement-breakpoint
CREATE TABLE "ssh_tickets" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"ticket_hash" text NOT NULL,
	"public_key_id" uuid NOT NULL,
	"grant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"capsule_id" uuid NOT NULL,
	"status" "ssh_ticket_status" DEFAULT 'issued'::"ssh_ticket_status" NOT NULL,
	"expires_at" timestamp(3) with time zone NOT NULL,
	"issued_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"redeemed_at" timestamp(3) with time zone,
	"revoked_at" timestamp(3) with time zone,
	CONSTRAINT "ssh_tickets_hash_check" CHECK ("ticket_hash" ~ '^sha256:[a-f0-9]{64}$'),
	CONSTRAINT "ssh_tickets_expiry_check" CHECK ("expires_at" > "issued_at"),
	CONSTRAINT "ssh_tickets_state_check" CHECK ((
          (
            "status" = 'issued'
            AND "redeemed_at" IS NULL
            AND "revoked_at" IS NULL
          )
          OR
          (
            "status" = 'redeemed'
            AND "redeemed_at" IS NOT NULL
            AND "revoked_at" IS NULL
          )
          OR
          (
            "status" = 'revoked'
            AND "revoked_at" IS NOT NULL
          )
        )),
	CONSTRAINT "ssh_tickets_timestamp_check" CHECK ((
          "redeemed_at" IS NULL
          OR "redeemed_at" >= "issued_at"
        )
        AND
        (
          "revoked_at" IS NULL
          OR "revoked_at" >= "issued_at"
        )
        AND
        (
          "redeemed_at" IS NULL
          OR "revoked_at" IS NULL
          OR "revoked_at" >= "redeemed_at"
        ))
);
--> statement-breakpoint
CREATE TABLE "capsule_destroy_operations" (
	"operation_id" uuid PRIMARY KEY,
	"schema_version" integer NOT NULL,
	"plan_digest" text NOT NULL,
	"target_count" integer NOT NULL,
	"planned_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"ssh_revocation" jsonb,
	"ssh_revoked_at" timestamp(3) with time zone,
	CONSTRAINT "capsule_destroy_operations_version_check" CHECK ("schema_version" = 1),
	CONSTRAINT "capsule_destroy_operations_digest_check" CHECK ("plan_digest" ~ '^sha256:[a-f0-9]{64}$'),
	CONSTRAINT "capsule_destroy_operations_count_check" CHECK ("target_count" >= 0),
	CONSTRAINT "capsule_destroy_operations_ssh_check" CHECK ((
          ("ssh_revocation" IS NULL AND "ssh_revoked_at" IS NULL)
          OR (
            "ssh_revocation" IS NOT NULL
            AND jsonb_typeof("ssh_revocation") = 'object'
            AND "ssh_revoked_at" IS NOT NULL
            AND "ssh_revoked_at" >= "planned_at"
          )
        ))
);
--> statement-breakpoint
CREATE TABLE "capsule_destroy_resources" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"operation_id" uuid NOT NULL,
	"target_digest" text NOT NULL,
	"target" jsonb NOT NULL,
	"proof" jsonb NOT NULL,
	"status" "capsule_destroy_resource_status" DEFAULT 'planned'::"capsule_destroy_resource_status" NOT NULL,
	"observation_before" jsonb,
	"observation_after" jsonb,
	"intent_at" timestamp(3) with time zone,
	"verified_at" timestamp(3) with time zone,
	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "capsule_destroy_resources_digest_check" CHECK ("target_digest" ~ '^sha256:[a-f0-9]{64}$'),
	CONSTRAINT "capsule_destroy_resources_documents_check" CHECK ((
          jsonb_typeof("target") = 'object'
          AND jsonb_typeof("proof") = 'object'
          AND ("observation_before" IS NULL OR jsonb_typeof("observation_before") = 'object')
          AND ("observation_after" IS NULL OR jsonb_typeof("observation_after") = 'object')
        )),
	CONSTRAINT "capsule_destroy_resources_state_check" CHECK ((
          (
            "status" = 'planned'
            AND "intent_at" IS NULL
            AND "observation_after" IS NULL
            AND "verified_at" IS NULL
            AND ("observation_before" IS NULL OR ("observation_before"->>'state') IS NOT DISTINCT FROM 'present')
          )
          OR (
            "status" = 'deleting'
            AND "observation_before" IS NOT NULL
            AND ("observation_before"->>'state') IS NOT DISTINCT FROM 'present'
            AND "intent_at" IS NOT NULL
            AND "observation_after" IS NULL
            AND "verified_at" IS NULL
          )
          OR (
            "status" = 'absent'
            AND "observation_before" IS NOT NULL
            AND ("observation_before"->>'state') IS NOT DISTINCT FROM 'absent'
            AND "intent_at" IS NULL
            AND "observation_after" IS NULL
            AND "verified_at" IS NOT NULL
          )
          OR (
            "status" = 'deleted'
            AND "observation_before" IS NOT NULL
            AND ("observation_before"->>'state') IS NOT DISTINCT FROM 'present'
            AND "intent_at" IS NOT NULL
            AND "observation_after" IS NOT NULL
            AND ("observation_after"->>'state') IS NOT DISTINCT FROM 'absent'
            AND "verified_at" IS NOT NULL
          )
          OR (
            "status" = 'unresolved'
            AND "verified_at" IS NULL
          )
        )),
	CONSTRAINT "capsule_destroy_resources_timeline_check" CHECK ((
          ("intent_at" IS NULL OR "intent_at" >= "created_at")
          AND ("observation_after" IS NULL OR "intent_at" IS NOT NULL)
          AND (
            "verified_at" IS NULL
            OR "verified_at" >= COALESCE("intent_at", "created_at")
          )
        ))
);
--> statement-breakpoint
CREATE TABLE "capsule_forks" (
	"capsule_id" uuid PRIMARY KEY,
	"origin_snapshot_id" uuid NOT NULL,
	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "capsule_gpu_assignments" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"capsule_id" uuid NOT NULL,
	"operation_id" uuid NOT NULL,
	"pci_address" text NOT NULL,
	"assigned_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"released_at" timestamp(3) with time zone,
	CONSTRAINT "capsule_gpu_assignments_pci_check" CHECK ("pci_address" ~ '^[0-9a-f]{4}:[0-9a-f]{2}:[0-9a-f]{2}\.[0-7]$')
);
--> statement-breakpoint
CREATE TABLE "capsule_operation_steps" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"operation_id" uuid NOT NULL,
	"capsule_id" uuid NOT NULL,
	"owner_id" uuid NOT NULL,
	"step_key" text NOT NULL,
	"status" "capsule_operation_step_status" DEFAULT 'pending'::"capsule_operation_step_status" NOT NULL,
	"metadata" jsonb,
	"started_at" timestamp(3) with time zone,
	"completed_at" timestamp(3) with time zone,
	"failed_at" timestamp(3) with time zone,
	"failure_code" text,
	"failure_message" text,
	"failure_details" jsonb,
	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "capsule_operations" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"owner_id" uuid NOT NULL,
	"actor_type" "capsule_actor_type" NOT NULL,
	"actor_id" uuid NOT NULL,
	"capsule_id" uuid NOT NULL,
	"type" "capsule_operation_type" NOT NULL,
	"status" "capsule_operation_status" DEFAULT 'accepted'::"capsule_operation_status" NOT NULL,
	"idempotency_key" uuid NOT NULL,
	"request_hash" text NOT NULL,
	"destroy_force" boolean DEFAULT false NOT NULL,
	"destroy_force_reason" text,
	"destroy_force_acknowledged" boolean DEFAULT false NOT NULL,
	"accepted_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"execution_started_at" timestamp(3) with time zone,
	"provider_mutation_started_at" timestamp(3) with time zone,
	"completed_at" timestamp(3) with time zone,
	"failed_at" timestamp(3) with time zone,
	"failure_code" text,
	"failure_message" text,
	"failure_details" jsonb,
	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "capsule_operations_destroy_force_check" CHECK ((
          (
            "destroy_force" = false
            AND "destroy_force_reason" IS NULL
            AND "destroy_force_acknowledged" = false
          )
          OR
          (
            "type" = 'destroy'
            AND "destroy_force" = true
            AND "destroy_force_reason" IS NOT NULL
            AND length(btrim("destroy_force_reason")) BETWEEN 1 AND 2000
            AND "destroy_force_reason" = btrim("destroy_force_reason")
            AND "destroy_force_acknowledged" = true
          )
        ))
);
--> statement-breakpoint
CREATE TABLE "capsule_previews" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"owner_id" uuid NOT NULL,
	"capsule_id" uuid NOT NULL,
	"application_name" text NOT NULL,
	"application_pin" jsonb NOT NULL,
	"host" text NOT NULL,
	"provider_route_id" text NOT NULL,
	"status" "capsule_preview_status" DEFAULT 'inactive'::"capsule_preview_status" NOT NULL,
	"withdrawal_requested_at" timestamp(3) with time zone,
	"current_runtime_ip" text,
	"current_configuration_digest" text,
	"current_configuration" jsonb,
	"pending_runtime_ip" text,
	"pending_configuration_digest" text,
	"pending_configuration" jsonb,
	"apply_intent_at" timestamp(3) with time zone,
	"applied_at" timestamp(3) with time zone,
	"verification_intent_at" timestamp(3) with time zone,
	"verification_evidence" jsonb,
	"verified_at" timestamp(3) with time zone,
	"remove_intent_at" timestamp(3) with time zone,
	"failure_code" text,
	"failure_message" text,
	"failure_details" jsonb,
	"failure_at" timestamp(3) with time zone,
	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "capsule_previews_host_check" CHECK ((
          length("host") BETWEEN 3 AND 253
          AND "host" = lower("host")
          AND "host" !~ '[*><@/?#]'
          AND "host" !~ '\.$'
        )),
	CONSTRAINT "capsule_previews_provider_route_id_check" CHECK ("provider_route_id" ~ '^qiln-preview-[a-z0-9](?:[a-z0-9-]{0,113}[a-z0-9])?$'),
	CONSTRAINT "capsule_previews_current_configuration_check" CHECK ((
          (
            "current_runtime_ip" IS NULL
            AND "current_configuration_digest" IS NULL
            AND "current_configuration" IS NULL
            AND "applied_at" IS NULL
          )
          OR
          (
            "current_runtime_ip" IS NOT NULL
            AND "current_configuration_digest" IS NOT NULL
            AND "current_configuration" IS NOT NULL
            AND jsonb_typeof("current_configuration") = 'object'
            AND "applied_at" IS NOT NULL
          )
        )),
	CONSTRAINT "capsule_previews_pending_configuration_check" CHECK ((
          (
            "pending_runtime_ip" IS NULL
            AND "pending_configuration_digest" IS NULL
            AND "pending_configuration" IS NULL
            AND "apply_intent_at" IS NULL
          )
          OR
          (
            "pending_runtime_ip" IS NOT NULL
            AND "pending_configuration_digest" IS NOT NULL
            AND "pending_configuration" IS NOT NULL
            AND jsonb_typeof("pending_configuration") = 'object'
            AND "apply_intent_at" IS NOT NULL
          )
        )),
	CONSTRAINT "capsule_previews_current_runtime_ip_check" CHECK ("current_runtime_ip" IS NULL OR length(btrim("current_runtime_ip")) BETWEEN 1 AND 255),
	CONSTRAINT "capsule_previews_pending_runtime_ip_check" CHECK ("pending_runtime_ip" IS NULL OR length(btrim("pending_runtime_ip")) BETWEEN 1 AND 255),
	CONSTRAINT "capsule_previews_current_configuration_digest_check" CHECK ((
          "current_configuration_digest" IS NULL
          OR "current_configuration_digest" ~ '^sha256:[a-f0-9]{64}$'
        )),
	CONSTRAINT "capsule_previews_pending_configuration_digest_check" CHECK ((
          "pending_configuration_digest" IS NULL
          OR "pending_configuration_digest" ~ '^sha256:[a-f0-9]{64}$'
        )),
	CONSTRAINT "capsule_previews_verification_check" CHECK ((
          (
            "verification_intent_at" IS NULL
            AND "verification_evidence" IS NULL
            AND "verified_at" IS NULL
          )
          OR
          (
            "current_runtime_ip" IS NOT NULL
            AND "verification_intent_at" IS NOT NULL
            AND "verification_evidence" IS NULL
            AND "verified_at" IS NULL
          )
          OR
          (
            "current_runtime_ip" IS NOT NULL
            AND "verification_intent_at" IS NOT NULL
            AND "verification_evidence" IS NOT NULL
            AND "verified_at" IS NOT NULL
          )
        )),
	CONSTRAINT "capsule_previews_remove_intent_check" CHECK ((
          "remove_intent_at" IS NULL
          OR (
            "current_runtime_ip" IS NOT NULL
            AND "pending_runtime_ip" IS NULL
          )
        )),
	CONSTRAINT "capsule_previews_status_check" CHECK ((
          (
            "status" = 'inactive'
            AND "current_runtime_ip" IS NULL
            AND "pending_runtime_ip" IS NULL
            AND "verification_intent_at" IS NULL
            AND "verification_evidence" IS NULL
            AND "verified_at" IS NULL
            AND "remove_intent_at" IS NULL
          )
          OR
          (
            "status" = 'applying'
            AND "pending_runtime_ip" IS NOT NULL
            AND "remove_intent_at" IS NULL
          )
          OR
          (
            "status" = 'verifying'
            AND "current_runtime_ip" IS NOT NULL
            AND "pending_runtime_ip" IS NULL
            AND "verification_intent_at" IS NOT NULL
            AND "verification_evidence" IS NULL
            AND "verified_at" IS NULL
            AND "remove_intent_at" IS NULL
          )
          OR
          (
            "status" = 'active'
            AND "current_runtime_ip" IS NOT NULL
            AND "pending_runtime_ip" IS NULL
            AND "verification_intent_at" IS NOT NULL
            AND "verification_evidence" IS NOT NULL
            AND "verified_at" IS NOT NULL
            AND "remove_intent_at" IS NULL
          )
          OR
          (
            "status" = 'degraded'
            AND "current_runtime_ip" IS NOT NULL
            AND "pending_runtime_ip" IS NULL
            AND "remove_intent_at" IS NULL
          )
          OR
          (
            "status" = 'removing'
            AND "current_runtime_ip" IS NOT NULL
            AND "pending_runtime_ip" IS NULL
            AND "remove_intent_at" IS NOT NULL
          )
          OR
          "status" = 'cleanup_required'
        )),
	CONSTRAINT "capsule_previews_failure_check" CHECK ((
          (
            "status" IN ('degraded', 'cleanup_required')
            AND "failure_code" IS NOT NULL
            AND "failure_message" IS NOT NULL
            AND "failure_details" IS NOT NULL
            AND "failure_at" IS NOT NULL
          )
          OR
          (
            "status" NOT IN ('degraded', 'cleanup_required')
            AND "failure_code" IS NULL
            AND "failure_message" IS NULL
            AND "failure_details" IS NULL
            AND "failure_at" IS NULL
          )
        )),
	CONSTRAINT "capsule_previews_timestamp_order_check" CHECK ((
          (
            "verification_intent_at" IS NULL
            OR (
              "applied_at" IS NOT NULL
              AND "verification_intent_at" >= "applied_at"
            )
          )
          AND
          (
            "verified_at" IS NULL
            OR (
              "verification_intent_at" IS NOT NULL
              AND "verified_at" >= "verification_intent_at"
            )
          )
          AND
          (
            "remove_intent_at" IS NULL
            OR (
              "applied_at" IS NOT NULL
              AND "remove_intent_at" >= "applied_at"
            )
          )
        ))
);
--> statement-breakpoint
CREATE TABLE "capsule_resources" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"owner_id" uuid NOT NULL,
	"capsule_id" uuid NOT NULL,
	"created_by_operation_id" uuid,
	"last_operation_id" uuid,
	"resource_type" "capsule_resource_type" NOT NULL,
	"provider" text DEFAULT 'incus' NOT NULL,
	"resource_key" text NOT NULL,
	"blueprint_volume_name" text,
	"status" "capsule_resource_status" DEFAULT 'planned'::"capsule_resource_status" NOT NULL,
	"cleanup_policy" "capsule_resource_cleanup_policy" NOT NULL,
	"metadata" jsonb,
	"failure_code" text,
	"failure_message" text,
	"failure_details" jsonb,
	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "capsule_resources_blueprint_volume_check" CHECK ((
          (
            "resource_type" IN ('zfs_volume', 'bind_mount')
            AND "blueprint_volume_name" IS NOT NULL
          )
          OR
          (
            "resource_type" NOT IN ('zfs_volume', 'bind_mount')
            AND "blueprint_volume_name" IS NULL
          )
        ))
);
--> statement-breakpoint
CREATE TABLE "capsule_seed_bindings" (
	"operation_id" uuid PRIMARY KEY,
	"build_id" uuid NOT NULL,
	"volume_name" text NOT NULL,
	"role" "capsule_seed_role" NOT NULL,
	"source_pin" jsonb,
	"accepted_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp(3) with time zone,
	"personalization_intent_at" timestamp(3) with time zone,
	"personalized_at" timestamp(3) with time zone,
	CONSTRAINT "capsule_seed_bindings_volume_check" CHECK (length(btrim("volume_name")) BETWEEN 1 AND 100),
	CONSTRAINT "capsule_seed_bindings_resolution_check" CHECK ((
          (
            "source_pin" IS NULL
            AND "resolved_at" IS NULL
            AND "role" IN ('builder', 'waiter')
          )
          OR (
            "source_pin" IS NOT NULL
            AND jsonb_typeof("source_pin") = 'object'
            AND "resolved_at" IS NOT NULL
            AND "resolved_at" >= "accepted_at"
            AND "role" IN ('waiter', 'hit')
          )
        )),
	CONSTRAINT "capsule_seed_bindings_personalization_check" CHECK ((
          (
            "personalization_intent_at" IS NULL
            AND "personalized_at" IS NULL
          )
          OR (
            "personalization_intent_at" IS NOT NULL
            AND "personalization_intent_at" >= "accepted_at"
            AND (
              "role" = 'builder'
              OR (
                "resolved_at" IS NOT NULL
                AND "personalization_intent_at" >= "resolved_at"
              )
            )
            AND (
              "personalized_at" IS NULL
              OR "personalized_at" >= "personalization_intent_at"
            )
          )
        ))
);
--> statement-breakpoint
CREATE TABLE "capsule_snapshot_create_resources" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"operation_id" uuid NOT NULL,
	"source_resource_id" uuid NOT NULL,
	"provider" "capsule_snapshot_resource_provider" NOT NULL,
	"kind" "capsule_snapshot_resource_kind" NOT NULL,
	"blueprint_volume_name" text NOT NULL,
	"project" text NOT NULL,
	"pool" text NOT NULL,
	"source_volume" text NOT NULL,
	"snapshot_name" text NOT NULL,
	"status" "capsule_snapshot_create_resource_status" DEFAULT 'planned'::"capsule_snapshot_create_resource_status" NOT NULL,
	"failure_code" text,
	"failure_message" text,
	"failure_details" jsonb,
	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "capsule_snap_create_resources_identity_check" CHECK ((
          length(btrim("project")) BETWEEN 1 AND 255
          AND length(btrim("pool")) BETWEEN 1 AND 255
          AND length(btrim("source_volume")) BETWEEN 1 AND 255
          AND length(btrim("snapshot_name")) BETWEEN 1 AND 255
        ))
);
--> statement-breakpoint
CREATE TABLE "capsule_snapshot_resource_references" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"snapshot_id" uuid NOT NULL,
	"source_resource_id" uuid NOT NULL,
	"create_resource_id" uuid NOT NULL,
	"provider" "capsule_snapshot_resource_provider" NOT NULL,
	"kind" "capsule_snapshot_resource_kind" NOT NULL,
	"blueprint_volume_name" text NOT NULL,
	"project" text NOT NULL,
	"pool" text NOT NULL,
	"source_volume" text NOT NULL,
	"snapshot_name" text NOT NULL,
	CONSTRAINT "capsule_snap_resource_ref_identity_check" CHECK ((
          length(btrim("project")) BETWEEN 1 AND 255
          AND length(btrim("pool")) BETWEEN 1 AND 255
          AND length(btrim("source_volume")) BETWEEN 1 AND 255
          AND length(btrim("snapshot_name")) BETWEEN 1 AND 255
        ))
);
--> statement-breakpoint
CREATE TABLE "capsule_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"capsule_id" uuid NOT NULL,
	"created_by_operation_id" uuid NOT NULL,
	"retired_by_operation_id" uuid,
	"retired_at" timestamp(3) with time zone,
	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "capsule_snapshots_retirement_check" CHECK ((
          ("retired_at" IS NULL AND "retired_by_operation_id" IS NULL)
          OR (
            "retired_at" IS NOT NULL
            AND "retired_by_operation_id" IS NOT NULL
            AND "retired_at" >= "created_at"
          )
        ))
);
--> statement-breakpoint
CREATE TABLE "capsules" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"owner_id" uuid NOT NULL,
	"name" text NOT NULL,
	"lifecycle_status" "capsule_lifecycle_status" DEFAULT 'provisioning'::"capsule_lifecycle_status" NOT NULL,
	"runtime_status" "capsule_runtime_status",
	"runtime_ip" text,
	"runtime_error_code" text,
	"runtime_error_message" text,
	"runtime_error_details" jsonb,
	"runtime_error_at" timestamp(3) with time zone,
	"cpu" text NOT NULL,
	"memory" text NOT NULL,
	"blueprint_pin" jsonb NOT NULL,
	"rootfs_image_pin" jsonb NOT NULL,
	"placement_pin" jsonb NOT NULL,
	"volume_sources" jsonb NOT NULL,
	"resource_inventory_digest" text,
	"destroyed_at" timestamp(3) with time zone,
	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "capsules_destroyed_timestamp_check" CHECK ((
          ("lifecycle_status" = 'destroyed' AND "destroyed_at" IS NOT NULL)
          OR
          ("lifecycle_status" <> 'destroyed' AND "destroyed_at" IS NULL)
        )),
	CONSTRAINT "capsules_runtime_status_check" CHECK (("lifecycle_status" = 'active') = ("runtime_status" IS NOT NULL)),
	CONSTRAINT "capsules_runtime_ip_check" CHECK ((
          "runtime_ip" IS NULL
          OR COALESCE("runtime_status" IN ('starting', 'online', 'stopping', 'error'), false)
        )),
	CONSTRAINT "capsules_runtime_error_details_check" CHECK ((
          "runtime_status" IS DISTINCT FROM 'error'
          OR (
            "runtime_error_code" IS NOT NULL
            AND "runtime_error_message" IS NOT NULL
            AND "runtime_error_details" IS NOT NULL
            AND "runtime_error_at" IS NOT NULL
          )
        ))
);
--> statement-breakpoint
CREATE TABLE "seed_builds" (
	"id" uuid PRIMARY KEY,
	"builder_operation_id" uuid NOT NULL,
	"digest" text NOT NULL,
	"identity" jsonb NOT NULL,
	"files" jsonb NOT NULL,
	"project" text NOT NULL,
	"pool" text NOT NULL,
	"volume" text NOT NULL,
	"snapshot" text NOT NULL,
	"volume_quota_bytes" bigint NOT NULL,
	"status" "seed_build_status" DEFAULT 'building'::"seed_build_status" NOT NULL,
	"accepted_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"installation_operation_id" uuid,
	"installed_at" timestamp(3) with time zone,
	"copy_source" jsonb,
	"copy_intent_at" timestamp(3) with time zone,
	"volume_created_at" text,
	"copied_at" timestamp(3) with time zone,
	"snapshot_intent_at" timestamp(3) with time zone,
	"source_pin" jsonb,
	"published_at" timestamp(3) with time zone,
	"failed_at" timestamp(3) with time zone,
	"failure_code" text,
	"failure_message" text,
	"failure_details" jsonb,
	CONSTRAINT "seed_builds_digest_check" CHECK ("digest" ~ '^sha256:[a-f0-9]{64}$'),
	CONSTRAINT "seed_builds_identity_check" CHECK ((
          jsonb_typeof("identity") = 'object'
          AND jsonb_typeof("files") = 'object'
          AND "project" = 'default'
          AND length(btrim("pool")) BETWEEN 1 AND 255
          AND "volume" = 'qiln-seed-' || "id"::text
          AND "snapshot" = 'ready'
          AND "volume_quota_bytes" BETWEEN 1 AND 9007199254740991
        )),
	CONSTRAINT "seed_builds_installation_check" CHECK ((
          ("installation_operation_id" IS NULL) = ("installed_at" IS NULL)
          AND ("installed_at" IS NULL OR "installed_at" >= "accepted_at")
        )),
	CONSTRAINT "seed_builds_copy_check" CHECK ((
          (
            "copy_intent_at" IS NULL
            AND "copy_source" IS NULL
          )
          OR (
            "copy_intent_at" IS NOT NULL
            AND "installed_at" IS NOT NULL
            AND "copy_intent_at" >= "installed_at"
            AND "copy_source" IS NOT NULL
            AND jsonb_typeof("copy_source") = 'object'
            AND ("copy_source"->>'pool') IS NOT DISTINCT FROM "pool"
            AND ("copy_source"->>'project') IS NOT NULL
            AND ("copy_source"->>'project') <> "project"
          )
        )),
	CONSTRAINT "seed_builds_copy_completion_check" CHECK ((
          (
            "copied_at" IS NULL
            AND "volume_created_at" IS NULL
          )
          OR (
            "copied_at" IS NOT NULL
            AND "copy_intent_at" IS NOT NULL
            AND "copied_at" >= "copy_intent_at"
            AND "volume_created_at" IS NOT NULL
            AND length("volume_created_at") > 0
          )
        )),
	CONSTRAINT "seed_builds_snapshot_intent_check" CHECK ((
          "snapshot_intent_at" IS NULL
          OR (
            "copied_at" IS NOT NULL
            AND "snapshot_intent_at" >= "copied_at"
          )
        )),
	CONSTRAINT "seed_builds_publication_check" CHECK ((
          (
            "status" <> 'ready'
            AND "published_at" IS NULL
            AND "source_pin" IS NULL
          )
          OR (
            "status" = 'ready'
            AND "published_at" IS NOT NULL
            AND "snapshot_intent_at" IS NOT NULL
            AND "published_at" >= "snapshot_intent_at"
            AND "source_pin" IS NOT NULL
            AND jsonb_typeof("source_pin") = 'object'
            AND ("source_pin"->>'project') IS NOT DISTINCT FROM "project"
            AND ("source_pin"->>'pool') IS NOT DISTINCT FROM "pool"
            AND ("source_pin"->>'volume') IS NOT DISTINCT FROM "volume"
            AND ("source_pin"->>'snapshot') IS NOT DISTINCT FROM "snapshot"
            AND ("source_pin"->>'createdAt') IS NOT NULL
          )
        )),
	CONSTRAINT "seed_builds_status_check" CHECK ((
          ("status" = 'building' AND "copy_intent_at" IS NULL)
          OR ("status" = 'publishing' AND "copy_intent_at" IS NOT NULL)
          OR "status" = 'ready'
          OR ("status" = 'failed' AND "copy_intent_at" IS NULL)
          OR "status" = 'cleanup_required'
        )),
	CONSTRAINT "seed_builds_failure_check" CHECK ((
          (
            "status" IN ('failed', 'cleanup_required')
            AND "failed_at" IS NOT NULL
            AND "failed_at" >= "accepted_at"
            AND "failure_code" IS NOT NULL
            AND "failure_message" IS NOT NULL
            AND "failure_details" IS NOT NULL
            AND jsonb_typeof("failure_details") = 'object'
          )
          OR (
            "status" NOT IN ('failed', 'cleanup_required')
            AND "failed_at" IS NULL
            AND "failure_code" IS NULL
            AND "failure_message" IS NULL
            AND "failure_details" IS NULL
          )
        ))
);
--> statement-breakpoint
CREATE INDEX "ssh_capsule_access_state_idx" ON "ssh_capsule_access" ("state");--> statement-breakpoint
CREATE INDEX "ssh_capsule_grants_key_owner_idx" ON "ssh_capsule_grants" ("key_owner_user_id");--> statement-breakpoint
CREATE INDEX "ssh_capsule_grants_capsule_owner_idx" ON "ssh_capsule_grants" ("capsule_owner_user_id");--> statement-breakpoint
CREATE INDEX "ssh_capsule_grants_capsule_idx" ON "ssh_capsule_grants" ("capsule_id");--> statement-breakpoint
CREATE INDEX "ssh_capsule_grants_admin_idx" ON "ssh_capsule_grants" ("bound_by_admin_user_id");--> statement-breakpoint
CREATE INDEX "ssh_capsule_grants_status_idx" ON "ssh_capsule_grants" ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "ssh_capsule_grants_active_key_unique_idx" ON "ssh_capsule_grants" ("public_key_id") WHERE "status" = 'active';--> statement-breakpoint
CREATE UNIQUE INDEX "ssh_public_keys_blob_unique_idx" ON "ssh_public_keys" ("public_key_blob");--> statement-breakpoint
CREATE INDEX "ssh_public_keys_owner_status_idx" ON "ssh_public_keys" ("owner_user_id","status");--> statement-breakpoint
CREATE INDEX "ssh_public_keys_fingerprint_idx" ON "ssh_public_keys" ("fingerprint");--> statement-breakpoint
CREATE UNIQUE INDEX "ssh_relays_ticket_unique_idx" ON "ssh_relays" ("ticket_id");--> statement-breakpoint
CREATE INDEX "ssh_relays_key_idx" ON "ssh_relays" ("public_key_id");--> statement-breakpoint
CREATE INDEX "ssh_relays_user_idx" ON "ssh_relays" ("user_id");--> statement-breakpoint
CREATE INDEX "ssh_relays_capsule_status_idx" ON "ssh_relays" ("capsule_id","status");--> statement-breakpoint
CREATE INDEX "ssh_relays_gateway_status_idx" ON "ssh_relays" ("gateway_instance_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "ssh_tickets_hash_unique_idx" ON "ssh_tickets" ("ticket_hash");--> statement-breakpoint
CREATE INDEX "ssh_tickets_key_idx" ON "ssh_tickets" ("public_key_id");--> statement-breakpoint
CREATE INDEX "ssh_tickets_grant_idx" ON "ssh_tickets" ("grant_id");--> statement-breakpoint
CREATE INDEX "ssh_tickets_user_idx" ON "ssh_tickets" ("user_id");--> statement-breakpoint
CREATE INDEX "ssh_tickets_capsule_status_idx" ON "ssh_tickets" ("capsule_id","status");--> statement-breakpoint
CREATE INDEX "ssh_tickets_status_expiry_idx" ON "ssh_tickets" ("status","expires_at");--> statement-breakpoint
CREATE INDEX "capsule_destroy_resources_operation_idx" ON "capsule_destroy_resources" ("operation_id");--> statement-breakpoint
CREATE INDEX "capsule_destroy_resources_status_idx" ON "capsule_destroy_resources" ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "capsule_destroy_resources_operation_target_unique_idx" ON "capsule_destroy_resources" ("operation_id","target_digest");--> statement-breakpoint
CREATE INDEX "capsule_forks_origin_snapshot_idx" ON "capsule_forks" ("origin_snapshot_id");--> statement-breakpoint
CREATE INDEX "capsule_gpu_assignments_capsule_idx" ON "capsule_gpu_assignments" ("capsule_id");--> statement-breakpoint
CREATE UNIQUE INDEX "capsule_gpu_assignments_active_pci_unique_idx" ON "capsule_gpu_assignments" ("pci_address") WHERE "released_at" IS NULL;--> statement-breakpoint
CREATE INDEX "capsule_operation_steps_operation_idx" ON "capsule_operation_steps" ("operation_id");--> statement-breakpoint
CREATE INDEX "capsule_operation_steps_capsule_idx" ON "capsule_operation_steps" ("capsule_id");--> statement-breakpoint
CREATE INDEX "capsule_operation_steps_owner_status_idx" ON "capsule_operation_steps" ("owner_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "capsule_operation_steps_operation_key_unique_idx" ON "capsule_operation_steps" ("operation_id","step_key");--> statement-breakpoint
CREATE INDEX "capsule_operations_owner_status_idx" ON "capsule_operations" ("owner_id","status");--> statement-breakpoint
CREATE INDEX "capsule_operations_actor_idx" ON "capsule_operations" ("actor_type","actor_id");--> statement-breakpoint
CREATE INDEX "capsule_operations_capsule_status_idx" ON "capsule_operations" ("capsule_id","status");--> statement-breakpoint
CREATE INDEX "capsule_operations_provider_mutation_started_idx" ON "capsule_operations" ("provider_mutation_started_at");--> statement-breakpoint
CREATE UNIQUE INDEX "capsule_operations_owner_idempotency_key_unique_idx" ON "capsule_operations" ("owner_id","idempotency_key");--> statement-breakpoint
CREATE UNIQUE INDEX "capsule_operations_capsule_nonterminal_unique_idx" ON "capsule_operations" ("capsule_id") WHERE "status" IN ('accepted', 'running');--> statement-breakpoint
CREATE UNIQUE INDEX "capsule_operations_capsule_create_unique_idx" ON "capsule_operations" ("capsule_id") WHERE "type" = 'create';--> statement-breakpoint
CREATE INDEX "capsule_previews_owner_idx" ON "capsule_previews" ("owner_id");--> statement-breakpoint
CREATE INDEX "capsule_previews_capsule_idx" ON "capsule_previews" ("capsule_id");--> statement-breakpoint
CREATE INDEX "capsule_previews_status_idx" ON "capsule_previews" ("status");--> statement-breakpoint
CREATE INDEX "capsule_previews_withdrawal_requested_idx" ON "capsule_previews" ("withdrawal_requested_at");--> statement-breakpoint
CREATE INDEX "capsule_previews_current_configuration_digest_idx" ON "capsule_previews" ("current_configuration_digest");--> statement-breakpoint
CREATE INDEX "capsule_previews_pending_configuration_digest_idx" ON "capsule_previews" ("pending_configuration_digest");--> statement-breakpoint
CREATE UNIQUE INDEX "capsule_previews_capsule_application_unique_idx" ON "capsule_previews" ("capsule_id","application_name");--> statement-breakpoint
CREATE UNIQUE INDEX "capsule_previews_host_unique_idx" ON "capsule_previews" ("host");--> statement-breakpoint
CREATE UNIQUE INDEX "capsule_previews_provider_route_id_unique_idx" ON "capsule_previews" ("provider_route_id");--> statement-breakpoint
CREATE INDEX "capsule_resources_owner_idx" ON "capsule_resources" ("owner_id");--> statement-breakpoint
CREATE INDEX "capsule_resources_capsule_idx" ON "capsule_resources" ("capsule_id");--> statement-breakpoint
CREATE INDEX "capsule_resources_created_by_operation_idx" ON "capsule_resources" ("created_by_operation_id");--> statement-breakpoint
CREATE INDEX "capsule_resources_last_operation_idx" ON "capsule_resources" ("last_operation_id");--> statement-breakpoint
CREATE INDEX "capsule_resources_resource_key_idx" ON "capsule_resources" ("resource_key");--> statement-breakpoint
CREATE INDEX "capsule_resources_blueprint_volume_idx" ON "capsule_resources" ("blueprint_volume_name");--> statement-breakpoint
CREATE UNIQUE INDEX "capsule_resources_operation_key_unique_idx" ON "capsule_resources" ("created_by_operation_id","resource_key");--> statement-breakpoint
CREATE UNIQUE INDEX "capsule_resources_capsule_key_unique_idx" ON "capsule_resources" ("capsule_id","resource_key");--> statement-breakpoint
CREATE UNIQUE INDEX "capsule_resources_capsule_blueprint_volume_unique_idx" ON "capsule_resources" ("capsule_id","blueprint_volume_name") WHERE "blueprint_volume_name" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "capsule_seed_bindings_build_idx" ON "capsule_seed_bindings" ("build_id");--> statement-breakpoint
CREATE UNIQUE INDEX "capsule_seed_bindings_builder_unique_idx" ON "capsule_seed_bindings" ("build_id") WHERE "role" = 'builder';--> statement-breakpoint
CREATE INDEX "capsule_snap_create_resources_operation_idx" ON "capsule_snapshot_create_resources" ("operation_id");--> statement-breakpoint
CREATE INDEX "capsule_snap_create_resources_source_resource_idx" ON "capsule_snapshot_create_resources" ("source_resource_id");--> statement-breakpoint
CREATE INDEX "capsule_snap_create_resources_status_idx" ON "capsule_snapshot_create_resources" ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "capsule_snap_create_resources_operation_source_unique_idx" ON "capsule_snapshot_create_resources" ("operation_id","source_resource_id");--> statement-breakpoint
CREATE UNIQUE INDEX "capsule_snap_create_resources_operation_volume_unique_idx" ON "capsule_snapshot_create_resources" ("operation_id","blueprint_volume_name");--> statement-breakpoint
CREATE UNIQUE INDEX "capsule_snap_create_resources_provider_identity_unique_idx" ON "capsule_snapshot_create_resources" ("provider","project","pool","source_volume","snapshot_name");--> statement-breakpoint
CREATE INDEX "capsule_snap_resource_ref_snapshot_idx" ON "capsule_snapshot_resource_references" ("snapshot_id");--> statement-breakpoint
CREATE INDEX "capsule_snap_resource_ref_source_resource_idx" ON "capsule_snapshot_resource_references" ("source_resource_id");--> statement-breakpoint
CREATE UNIQUE INDEX "capsule_snap_resource_ref_create_resource_unique_idx" ON "capsule_snapshot_resource_references" ("create_resource_id");--> statement-breakpoint
CREATE UNIQUE INDEX "capsule_snap_resource_ref_snapshot_source_unique_idx" ON "capsule_snapshot_resource_references" ("snapshot_id","source_resource_id");--> statement-breakpoint
CREATE UNIQUE INDEX "capsule_snap_resource_ref_snapshot_volume_unique_idx" ON "capsule_snapshot_resource_references" ("snapshot_id","blueprint_volume_name");--> statement-breakpoint
CREATE UNIQUE INDEX "capsule_snap_resource_ref_provider_identity_unique_idx" ON "capsule_snapshot_resource_references" ("provider","project","pool","source_volume","snapshot_name");--> statement-breakpoint
CREATE INDEX "capsule_snapshots_capsule_created_idx" ON "capsule_snapshots" ("capsule_id","created_at");--> statement-breakpoint
CREATE INDEX "capsule_snapshots_retired_by_operation_idx" ON "capsule_snapshots" ("retired_by_operation_id");--> statement-breakpoint
CREATE UNIQUE INDEX "capsule_snapshots_created_by_operation_unique_idx" ON "capsule_snapshots" ("created_by_operation_id");--> statement-breakpoint
CREATE INDEX "capsules_owner_idx" ON "capsules" ("owner_id");--> statement-breakpoint
CREATE INDEX "capsules_owner_lifecycle_status_idx" ON "capsules" ("owner_id","lifecycle_status");--> statement-breakpoint
CREATE UNIQUE INDEX "capsules_owner_name_unique_idx" ON "capsules" ("owner_id","name") WHERE "lifecycle_status" NOT IN ('destroyed', 'creation_failed');--> statement-breakpoint
CREATE UNIQUE INDEX "seed_builds_builder_operation_unique_idx" ON "seed_builds" ("builder_operation_id");--> statement-breakpoint
CREATE UNIQUE INDEX "seed_builds_protected_digest_unique_idx" ON "seed_builds" ("digest") WHERE "status" <> 'failed';--> statement-breakpoint
CREATE UNIQUE INDEX "seed_builds_provider_volume_unique_idx" ON "seed_builds" ("project","pool","volume");--> statement-breakpoint
CREATE INDEX "seed_builds_pool_status_idx" ON "seed_builds" ("pool","status");--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "ssh_capsule_access" ADD CONSTRAINT "ssh_capsule_access_capsule_id_capsules_id_fkey" FOREIGN KEY ("capsule_id") REFERENCES "capsules"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "ssh_capsule_grants" ADD CONSTRAINT "ssh_capsule_grants_public_key_id_ssh_public_keys_id_fkey" FOREIGN KEY ("public_key_id") REFERENCES "ssh_public_keys"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "ssh_capsule_grants" ADD CONSTRAINT "ssh_capsule_grants_key_owner_user_id_users_id_fkey" FOREIGN KEY ("key_owner_user_id") REFERENCES "users"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "ssh_capsule_grants" ADD CONSTRAINT "ssh_capsule_grants_capsule_owner_user_id_users_id_fkey" FOREIGN KEY ("capsule_owner_user_id") REFERENCES "users"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "ssh_capsule_grants" ADD CONSTRAINT "ssh_capsule_grants_capsule_id_capsules_id_fkey" FOREIGN KEY ("capsule_id") REFERENCES "capsules"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "ssh_capsule_grants" ADD CONSTRAINT "ssh_capsule_grants_bound_by_admin_user_id_users_id_fkey" FOREIGN KEY ("bound_by_admin_user_id") REFERENCES "users"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "ssh_capsule_grants" ADD CONSTRAINT "ssh_capsule_grants_revoked_by_user_id_users_id_fkey" FOREIGN KEY ("revoked_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "ssh_public_keys" ADD CONSTRAINT "ssh_public_keys_owner_user_id_users_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "ssh_relays" ADD CONSTRAINT "ssh_relays_ticket_id_ssh_tickets_id_fkey" FOREIGN KEY ("ticket_id") REFERENCES "ssh_tickets"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "ssh_relays" ADD CONSTRAINT "ssh_relays_public_key_id_ssh_public_keys_id_fkey" FOREIGN KEY ("public_key_id") REFERENCES "ssh_public_keys"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "ssh_relays" ADD CONSTRAINT "ssh_relays_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "ssh_relays" ADD CONSTRAINT "ssh_relays_capsule_id_capsules_id_fkey" FOREIGN KEY ("capsule_id") REFERENCES "capsules"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "ssh_tickets" ADD CONSTRAINT "ssh_tickets_public_key_id_ssh_public_keys_id_fkey" FOREIGN KEY ("public_key_id") REFERENCES "ssh_public_keys"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "ssh_tickets" ADD CONSTRAINT "ssh_tickets_grant_id_ssh_capsule_grants_id_fkey" FOREIGN KEY ("grant_id") REFERENCES "ssh_capsule_grants"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "ssh_tickets" ADD CONSTRAINT "ssh_tickets_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "ssh_tickets" ADD CONSTRAINT "ssh_tickets_capsule_id_capsules_id_fkey" FOREIGN KEY ("capsule_id") REFERENCES "capsules"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "capsule_destroy_operations" ADD CONSTRAINT "capsule_destroy_operations_leo1tnu2YDFM_fkey" FOREIGN KEY ("operation_id") REFERENCES "capsule_operations"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "capsule_destroy_resources" ADD CONSTRAINT "capsule_destroy_resources_ua2kIrdynkjU_fkey" FOREIGN KEY ("operation_id") REFERENCES "capsule_destroy_operations"("operation_id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "capsule_forks" ADD CONSTRAINT "capsule_forks_capsule_id_capsules_id_fkey" FOREIGN KEY ("capsule_id") REFERENCES "capsules"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "capsule_forks" ADD CONSTRAINT "capsule_forks_origin_snapshot_id_capsule_snapshots_id_fkey" FOREIGN KEY ("origin_snapshot_id") REFERENCES "capsule_snapshots"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "capsule_gpu_assignments" ADD CONSTRAINT "capsule_gpu_assignments_capsule_id_capsules_id_fkey" FOREIGN KEY ("capsule_id") REFERENCES "capsules"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "capsule_gpu_assignments" ADD CONSTRAINT "capsule_gpu_assignments_operation_id_capsule_operations_id_fkey" FOREIGN KEY ("operation_id") REFERENCES "capsule_operations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "capsule_operation_steps" ADD CONSTRAINT "capsule_operation_steps_operation_id_capsule_operations_id_fkey" FOREIGN KEY ("operation_id") REFERENCES "capsule_operations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "capsule_operation_steps" ADD CONSTRAINT "capsule_operation_steps_capsule_id_capsules_id_fkey" FOREIGN KEY ("capsule_id") REFERENCES "capsules"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "capsule_operation_steps" ADD CONSTRAINT "capsule_operation_steps_owner_id_users_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "capsule_operations" ADD CONSTRAINT "capsule_operations_owner_id_users_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "capsule_operations" ADD CONSTRAINT "capsule_operations_capsule_id_capsules_id_fkey" FOREIGN KEY ("capsule_id") REFERENCES "capsules"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "capsule_previews" ADD CONSTRAINT "capsule_previews_owner_id_users_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "capsule_previews" ADD CONSTRAINT "capsule_previews_capsule_id_capsules_id_fkey" FOREIGN KEY ("capsule_id") REFERENCES "capsules"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "capsule_resources" ADD CONSTRAINT "capsule_resources_owner_id_users_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "capsule_resources" ADD CONSTRAINT "capsule_resources_capsule_id_capsules_id_fkey" FOREIGN KEY ("capsule_id") REFERENCES "capsules"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "capsule_resources" ADD CONSTRAINT "capsule_resources_BKfdI0Cips3z_fkey" FOREIGN KEY ("created_by_operation_id") REFERENCES "capsule_operations"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "capsule_resources" ADD CONSTRAINT "capsule_resources_last_operation_id_capsule_operations_id_fkey" FOREIGN KEY ("last_operation_id") REFERENCES "capsule_operations"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "capsule_seed_bindings" ADD CONSTRAINT "capsule_seed_bindings_operation_id_capsule_operations_id_fkey" FOREIGN KEY ("operation_id") REFERENCES "capsule_operations"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "capsule_seed_bindings" ADD CONSTRAINT "capsule_seed_bindings_build_id_seed_builds_id_fkey" FOREIGN KEY ("build_id") REFERENCES "seed_builds"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "capsule_snapshot_create_resources" ADD CONSTRAINT "capsule_snapshot_create_resources_wa5M3b4rgORk_fkey" FOREIGN KEY ("operation_id") REFERENCES "capsule_operations"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "capsule_snapshot_create_resources" ADD CONSTRAINT "capsule_snapshot_create_resources_3qHB1JVdRqNO_fkey" FOREIGN KEY ("source_resource_id") REFERENCES "capsule_resources"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "capsule_snapshot_resource_references" ADD CONSTRAINT "capsule_snapshot_resource_references_7Dfg2YH3xUvN_fkey" FOREIGN KEY ("snapshot_id") REFERENCES "capsule_snapshots"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "capsule_snapshot_resource_references" ADD CONSTRAINT "capsule_snapshot_resource_references_2uWzcdO8mjcn_fkey" FOREIGN KEY ("source_resource_id") REFERENCES "capsule_resources"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "capsule_snapshot_resource_references" ADD CONSTRAINT "capsule_snapshot_resource_references_fcgRO47y8C1i_fkey" FOREIGN KEY ("create_resource_id") REFERENCES "capsule_snapshot_create_resources"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "capsule_snapshots" ADD CONSTRAINT "capsule_snapshots_capsule_id_capsules_id_fkey" FOREIGN KEY ("capsule_id") REFERENCES "capsules"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "capsule_snapshots" ADD CONSTRAINT "capsule_snapshots_vkZVX4LWIn8d_fkey" FOREIGN KEY ("created_by_operation_id") REFERENCES "capsule_operations"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "capsule_snapshots" ADD CONSTRAINT "capsule_snapshots_XdcXfRJAHhSY_fkey" FOREIGN KEY ("retired_by_operation_id") REFERENCES "capsule_operations"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "capsules" ADD CONSTRAINT "capsules_owner_id_users_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "seed_builds" ADD CONSTRAINT "seed_builds_builder_operation_id_capsule_operations_id_fkey" FOREIGN KEY ("builder_operation_id") REFERENCES "capsule_operations"("id") ON DELETE RESTRICT;