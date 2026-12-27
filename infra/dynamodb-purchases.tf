resource "aws_dynamodb_table" "purchases" {
  name         = "coral-purchases"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "id"
  attribute {
    name = "id"
    type = "S"
  }
  tags = {
    Name        = "coral-purchases"
    Environment = "UAT"
  }
}
