resource "aws_dynamodb_table" "promotions" {
  name         = "coral-promotions"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "id"
  attribute {
    name = "id"
    type = "S"
  }
  tags = {
    Name        = "coral-promotions"
    Environment = "UAT"
  }
}
