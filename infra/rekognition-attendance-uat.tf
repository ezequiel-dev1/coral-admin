# Face collection for attendance enrollment (UAT only for now).
# Holds facial feature vectors, not images. Treat as highly sensitive biometric data.
# The production collection (coral-attendance-production) is added in a later phase.
resource "aws_rekognition_collection" "attendance_uat" {
  collection_id = "coral-attendance-uat"
  tags = {
    Name        = "coral-attendance-uat"
    Environment = "UAT"
  }
}
