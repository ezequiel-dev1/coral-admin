resource "aws_dynamodb_table" "menu_categories" {
  name         = "coral-menu-categories"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "id"
  attribute {
    name = "id"
    type = "S"
  }
  tags = {
    Name        = "coral-menu-categories"
    Environment = "UAT"
  }
}
