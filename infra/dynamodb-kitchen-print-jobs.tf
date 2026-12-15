# Idempotency is the table key: location + destination + client UUID.  Job IDs
# remain random and are never derived from order content.
resource "aws_dynamodb_table" "kitchen_print_jobs" {
  name         = "coral-kitchen-print-jobs"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "idempotencyKey"

  attribute {
    name = "idempotencyKey"
    type = "S"
  }

  attribute {
    name = "id"
    type = "S"
  }

  attribute {
    name = "locationId"
    type = "S"
  }

  attribute {
    name = "statusChangedAt"
    type = "S"
  }

  # Lookup by job ID for claim/complete/fail (replaces a table scan).
  global_secondary_index {
    name            = "jobId-index"
    hash_key        = "id"
    projection_type = "ALL"
  }

  # Queue listing per location, ordered by last state change.
  global_secondary_index {
    name            = "location-status-index"
    hash_key        = "locationId"
    range_key       = "statusChangedAt"
    projection_type = "ALL"
  }

  # Only terminal jobs carry expiresAt, so pending/claimed jobs never expire.
  ttl {
    attribute_name = "expiresAt"
    enabled        = true
  }

  tags = { Name = "coral-kitchen-print-jobs", Environment = "UAT" }
}

resource "aws_dynamodb_table" "kitchen_printer_status" {
  name         = "coral-kitchen-printer-status"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "locationId"

  attribute {
    name = "locationId"
    type = "S"
  }

  tags = { Name = "coral-kitchen-printer-status", Environment = "UAT" }
}
