# Append-only attendance events (UAT). Production table is added at launch.
resource "aws_dynamodb_table" "attendance_events" {
  name         = "coral-attendance-events"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "employeeId"
  range_key    = "occurredAt"

  attribute {
    name = "employeeId"
    type = "S"
  }
  attribute {
    name = "occurredAt"
    type = "S"
  }
  attribute {
    name = "businessDate"
    type = "S"
  }

  global_secondary_index {
    name            = "byBusinessDate"
    hash_key        = "businessDate"
    range_key       = "occurredAt"
    projection_type = "ALL"
  }

  # Attendance feeds payroll, so keep point-in-time recovery on.
  point_in_time_recovery {
    enabled = true
  }

  tags = {
    Name        = "coral-attendance-events"
    Environment = "UAT"
  }
}
