resource "aws_dynamodb_table" "audit_events" {
  name         = "coral-audit-events"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "entityId"
  range_key    = "eventId"

  attribute {
    name = "entityId"
    type = "S"
  }

  attribute {
    name = "eventId"
    type = "S"
  }

  # Only print-job events set expiresAt; other audit events are kept indefinitely.
  ttl {
    attribute_name = "expiresAt"
    enabled        = true
  }
  tags = { Name = "coral-audit-events", Environment = "UAT" }
}
