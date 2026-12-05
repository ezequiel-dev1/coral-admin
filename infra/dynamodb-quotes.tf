resource "aws_dynamodb_table" "quotes" {
  name         = "coral-quotes"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "id"

  attribute {
    name = "id"
    type = "S"
  }

  tags = {
    Name        = "coral-quotes"
    Environment = "UAT"
  }
}
