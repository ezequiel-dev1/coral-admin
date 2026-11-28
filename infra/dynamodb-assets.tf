resource "aws_dynamodb_table" "assets" {
  name         = "coral-assets"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "id"

  attribute {
    name = "id"
    type = "S"
  }

  tags = {
    Name        = "coral-assets"
    Environment = "UAT"
  }
}
