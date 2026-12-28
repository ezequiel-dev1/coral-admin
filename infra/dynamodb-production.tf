# Production DynamoDB tables (coral-prod-*). The UAT tables are the original
# coral-* ones defined in the sibling dynamodb*.tf files. The app picks which
# set to use with NEXT_PUBLIC_APP_ENV (see app/lib/tables.ts).
#
# Key schemas mirror the UAT tables exactly.

locals {
  production_tables = {
    "shared-loans"           = { hash_key = "id", range_key = null }
    "investments"            = { hash_key = "id", range_key = null }
    "ledger"                 = { hash_key = "id", range_key = null }
    "menu-items"             = { hash_key = "id", range_key = null }
    "menu-ingredients"       = { hash_key = "id", range_key = null }
    "menu-categories"        = { hash_key = "id", range_key = null }
    "recipes"                = { hash_key = "id", range_key = null }
    "promotions"             = { hash_key = "id", range_key = null }
    "orders"                 = { hash_key = "id", range_key = null }
    "kitchen-print-jobs"     = { hash_key = "idempotencyKey", range_key = null, print_queue_indexes = true }
    "kitchen-printer-status" = { hash_key = "locationId", range_key = null }
    "audit-events"           = { hash_key = "entityId", range_key = "eventId", ttl = true }
    "feedback"               = { hash_key = "id", range_key = null }
    "reservations"           = { hash_key = "id", range_key = null }
    "employees"              = { hash_key = "id", range_key = null }
    "payroll-receipts"       = { hash_key = "id", range_key = null }
    "assets"                 = { hash_key = "id", range_key = null }
    "quotes"                 = { hash_key = "id", range_key = null }
    "purchases"              = { hash_key = "id", range_key = null }
    "loan-charges"           = { hash_key = "loanId", range_key = "chargeId" }
  }
}

resource "aws_dynamodb_table" "production" {
  for_each = local.production_tables

  name         = "coral-prod-${each.key}"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = each.value.hash_key
  range_key    = each.value.range_key

  dynamic "attribute" {
    for_each = toset(concat(
      compact([each.value.hash_key, each.value.range_key]),
      try(each.value.print_queue_indexes, false) ? ["id", "locationId", "statusChangedAt"] : [],
    ))
    content {
      name = attribute.value
      type = "S"
    }
  }
  # Print queue: lookup by job ID, and per-location listing ordered by last state change.
  dynamic "global_secondary_index" {
    for_each = try(each.value.print_queue_indexes, false) ? {
      "jobId-index"           = { hash_key = "id", range_key = null }
      "location-status-index" = { hash_key = "locationId", range_key = "statusChangedAt" }
    } : {}
    content {
      name            = global_secondary_index.key
      hash_key        = global_secondary_index.value.hash_key
      range_key       = global_secondary_index.value.range_key
      projection_type = "ALL"
    }
  }
  # Only terminal print jobs and print-job audit events set expiresAt.
  dynamic "ttl" {
    for_each = (try(each.value.print_queue_indexes, false) || try(each.value.ttl, false)) ? [1] : []
    content {
      attribute_name = "expiresAt"
      enabled        = true
    }
  }

  tags = {
    Name        = "coral-prod-${each.key}"
    Environment = "production"
  }
}

