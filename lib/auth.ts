import { generateOTP, sendOTPEmail, sendWelcomeEmail, isValidEmail } from "./email"
import { generateSMSOTP, sendOTPSMS, isValidPhoneNumber } from "./sms"
import { prisma } from "./prisma"
import bcrypt from "bcryptjs"

// Types for authentication
export interface User {
  id: string
  email?: string
  mobile?: string
  first_name?: string
  last_name?: string
  email_verified?: boolean | null
  mobile_verified?: boolean | null
  status: "ACTIVE" | "INACTIVE" | "SUSPENDED" | "PENDING" | "PENDING_VERIFICATION"
  organizationId?: string
}

export interface OTPData {
  id?: string
  userId?: string | null
  identifier: string
  code: string
  type: "EMAIL_VERIFICATION" | "PASSWORD_RESET" | "TWO_FACTOR" | "REGISTRATION" | "LOGIN" | "MOBILE_VERIFICATION"
  expiresAt: Date
  verified?: boolean
  attempts?: number
}

// Map purpose to OTPType
const mapPurposeToOTPType = (
  purpose: string,
): "EMAIL_VERIFICATION" | "PASSWORD_RESET" | "TWO_FACTOR" | "REGISTRATION" | "LOGIN" | "MOBILE_VERIFICATION" => {
  const normalized = purpose.toUpperCase()
  switch (normalized) {
    case "REGISTRATION":
      return "REGISTRATION"
    case "LOGIN":
      return "LOGIN"
    case "PASSWORD_RESET":
      return "PASSWORD_RESET"
    case "EMAIL_VERIFICATION":
      return "EMAIL_VERIFICATION"
    case "MOBILE_VERIFICATION":
      return "MOBILE_VERIFICATION"
    case "TWO_FACTOR":
      return "TWO_FACTOR"
    default:
      throw new Error(`Invalid purpose: ${purpose}`)
  }
}

// User registration
export const registerUser = async (userData: {
  firstName: string
  lastName: string
  email: string
  mobile?: string
  password: string
}): Promise<{ success: boolean; userId?: string; error?: string }> => {
  try {
    if (!userData.firstName?.trim()) {
      return { success: false, error: "First name is required" }
    }

    if (!userData.lastName?.trim()) {
      return { success: false, error: "Last name is required" }
    }

    if (!isValidEmail(userData.email)) {
      return { success: false, error: "Invalid email format" }
    }

    if (userData.mobile && !isValidPhoneNumber(userData.mobile)) {
      return { success: false, error: "Invalid mobile number format" }
    }

    if (!userData.password || userData.password.length < 8 || !/^(?=.*[0-9])(?=.*[!@#$%^&*])/.test(userData.password)) {
      return {
        success: false,
        error: "Password must be 8+ characters with at least one number and one special character",
      }
    }

    const existingUser = await prisma.user.findFirst({
      where: {
        OR: [{ email: userData.email }, userData.mobile ? { mobile: userData.mobile } : {}].filter(
          (condition) => Object.keys(condition).length > 0,
        ),
      },
    })

    if (existingUser) {
      return {
        success: false,
        error: `User already exists with this ${existingUser.email === userData.email ? "email" : "mobile number"}`,
      }
    }

    const hashedPassword = await bcrypt.hash(userData.password, 12)

    const newUser = await prisma.user.create({
      data: {
        email: userData.email,
        mobile: userData.mobile || null,
        first_name: userData.firstName,
        last_name: userData.lastName,
        password: hashedPassword,
        email_verified: false,
        mobile_verified: false,
        status: "PENDING_VERIFICATION",
      },
    })

    return { success: true, userId: newUser.id }
  } catch (error: any) {
    console.error("Registration error:", error)
    if (error.code === "P2002") {
      return {
        success: false,
        error: `A user with this ${error.meta?.target?.includes("email") ? "email" : "mobile number"} already exists`,
      }
    }
    if (error.code === "P1001") {
      return { success: false, error: "Database connection failed" }
    }
    return { success: false, error: `Registration failed: ${error.message || "Unknown error"}` }
  } finally {
    await prisma.$disconnect()
  }
}

// Send OTP for verification
export const sendOTP = async (
  identifier: string,
  type: "email" | "mobile",
  purpose: "REGISTRATION" | "LOGIN" | "PASSWORD_RESET" | "EMAIL_VERIFICATION" | "MOBILE_VERIFICATION" | "TWO_FACTOR",
): Promise<{ success: boolean; error?: string }> => {
  try {
    if (type === "email" && !isValidEmail(identifier)) {
      return { success: false, error: "Invalid email format" }
    }

    if (type === "mobile" && !isValidPhoneNumber(identifier)) {
      return { success: false, error: "Invalid mobile number format" }
    }

    const user = await prisma.user.findFirst({
      where: {
        OR: [type === "email" ? { email: identifier } : {}, type === "mobile" ? { mobile: identifier } : {}].filter(
          (condition) => Object.keys(condition).length > 0,
        ),
      },
    })

    if (!user && purpose !== "REGISTRATION" && purpose !== "EMAIL_VERIFICATION" && purpose !== "MOBILE_VERIFICATION") {
      return { success: false, error: "User not found" }
    }

    const otp = type === "email" ? generateOTP() : generateSMSOTP()
    const otpType = mapPurposeToOTPType(purpose)

    await prisma.OTPCode.deleteMany({
      where: {
        identifier,
        type: otpType,
      },
    })

    await prisma.OTPCode.create({
      data: {
        userId: user?.id || null,
        code: otp,
        type: otpType,
        identifier,
        expiresAt: new Date(Date.now() + 5 * 60 * 1000),
        verified: false,
        attempts: 0,
      },
    })

    let sendResult: boolean
    let errorMessage: string | undefined

    // Convert purpose to lowercase for sendOTPEmail/sendOTPSMS
    const emailPurpose = purpose.toLowerCase() as "registration" | "login" | "password_reset"

    if (type === "email") {
      try {
        sendResult = await sendOTPEmail(identifier, otp, emailPurpose)
      } catch (error) {
        console.error("sendOTPEmail failed:", error)
        errorMessage = error instanceof Error ? error.message : "Failed to send email"
        sendResult = false
      }
    } else {
      const smsResult = await sendOTPSMS(identifier, otp, emailPurpose)
      sendResult = smsResult.success
      errorMessage = smsResult.error
    }

    if (!sendResult) {
      return { success: false, error: errorMessage || `Failed to send OTP via ${type}` }
    }

    return { success: true }
  } catch (error: any) {
    console.error("Send OTP error:", error)
    if (error.code === "P2002") {
      return { success: false, error: "OTP creation failed due to duplicate entry" }
    }
    if (error.code === "P1001") {
      return { success: false, error: "Database connection failed" }
    }
    if (error.code === "P2003") {
      return { success: false, error: "Invalid user ID for OTP creation" }
    }
    return { success: false, error: `Failed to send OTP: ${error.message || "Unknown error"}` }
  } finally {
    await prisma.$disconnect()
  }
}

// Verify OTP
export const verifyOTP = async (
  identifier: string,
  code: string,
  purpose: "REGISTRATION" | "LOGIN" | "PASSWORD_RESET" | "EMAIL_VERIFICATION" | "MOBILE_VERIFICATION" | "TWO_FACTOR",
): Promise<{ success: boolean; userId?: string; error?: string }> => {
  try {
    const otpType = mapPurposeToOTPType(purpose)

    const otpRecord = await prisma.OTPCode.findFirst({
      where: {
        identifier,
        type: otpType,
        verified: { equals: false },
      },
    })

    if (!otpRecord) {
      return { success: false, error: "Invalid or expired OTP" }
    }

    if (new Date() > otpRecord.expiresAt) {
      return { success: false, error: "OTP has expired" }
    }

    if ((otpRecord.attempts ?? 0) >= 3) {
      return { success: false, error: "Too many failed attempts" }
    }

    if (otpRecord.code !== code) {
      await prisma.OTPCode.update({
        where: { id: otpRecord.id },
        data: { attempts: (otpRecord.attempts ?? 0) + 1 },
      })
      return { success: false, error: "Invalid OTP code" }
    }

    await prisma.OTPCode.update({
      where: { id: otpRecord.id },
      data: { verified: true, used: true },
    })

    const user = await prisma.user.findFirst({
      where: {
        OR: [{ email: identifier }, { mobile: identifier }],
      },
    })

    if (otpType === "REGISTRATION" || otpType === "EMAIL_VERIFICATION" || otpType === "MOBILE_VERIFICATION") {
      if (user) {
        const updateData: any = {}
        if (user.email === identifier) {
          updateData.email_verified = true
        }
        if (user.mobile === identifier) {
          updateData.mobile_verified = true
        }
        if (user.email_verified || user.mobile_verified || updateData.email_verified || updateData.mobile_verified) {
          updateData.status = "ACTIVE"
        }

        await prisma.user.update({
          where: { id: user.id },
          data: updateData,
        })

        if ((updateData.email_verified || user.email_verified) && user.email) {
          await sendWelcomeEmail(user.email, user.first_name || "User")
        }
      }
    }

    return { success: true, userId: user?.id || otpRecord.userId || undefined }
  } catch (error: any) {
    console.error("Verify OTP error:", error)
    return { success: false, error: `OTP verification failed: ${error.message || "Unknown error"}` }
  } finally {
    await prisma.$disconnect()
  }
}

// Login with password
export const loginWithPassword = async (
  identifier: string,
  password: string,
): Promise<{ success: boolean; user?: User; error?: string }> => {
  try {
    const user = await prisma.user.findFirst({
      where: {
        OR: [{ email: identifier }, { mobile: identifier }],
      },
    })

    if (!user) {
      return { success: false, error: "User not found" }
    }

    if (user.status !== "ACTIVE") {
      return { success: false, error: `Account is ${user.status}` }
    }

    const isValidPassword = await bcrypt.compare(password, user.password || "")
    if (!isValidPassword) {
      return { success: false, error: "Invalid password" }
    }

    return {
      success: true,
      user: {
        id: user.id,
        email: user.email || undefined,
        mobile: user.mobile || undefined,
        first_name: user.first_name || undefined,
        last_name: user.last_name || undefined,
        email_verified: user.email_verified ?? false,
        mobile_verified: user.mobile_verified ?? false,
        status: user.status,
        organizationId: user.organizationId || undefined,
      },
    }
  } catch (error: any) {
    console.error("Login error:", error)
    return { success: false, error: `Login failed: ${error.message || "Unknown error"}` }
  } finally {
    await prisma.$disconnect()
  }
}

// Reset password
export const resetPassword = async (
  identifier: string,
  newPassword: string,
  otpCode: string,
): Promise<{ success: boolean; error?: string }> => {
  try {
    const otpResult = await verifyOTP(identifier, otpCode, "PASSWORD_RESET")
    if (!otpResult.success) {
      return otpResult
    }

    const user = await prisma.user.findFirst({
      where: {
        OR: [{ email: identifier }, { mobile: identifier }],
      },
    })

    if (!user) {
      return { success: false, error: "User not found" }
    }

    if (newPassword.length < 8 || !/^(?=.*[0-9])(?=.*[!@#$%^&*])/.test(newPassword)) {
      return {
        success: false,
        error: "New password must be 8+ characters with at least one number and one special character",
      }
    }

    const hashedPassword = await bcrypt.hash(newPassword, 12)

    await prisma.user.update({
      where: { id: user.id },
      data: {
        password: hashedPassword,
      },
    })

    return { success: true }
  } catch (error: any) {
    console.error("Reset password error:", error)
    return { success: false, error: `Password reset failed: ${error.message || "Unknown error"}` }
  } finally {
    await prisma.$disconnect()
  }
}

// Get user by ID
export const getUserById = async (userId: string): Promise<User | null> => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
    })

    if (!user) return null

    return {
      id: user.id,
      email: user.email || undefined,
      mobile: user.mobile || undefined,
      first_name: user.first_name || undefined,
      last_name: user.last_name || undefined,
      email_verified: user.email_verified ?? false,
      mobile_verified: user.mobile_verified ?? false,
      status: user.status,
      organizationId: user.organizationId || undefined,
    }
  } catch (error: any) {
    console.error("Get user error:", error)
    return null
  } finally {
    await prisma.$disconnect()
  }
}

// Update user profile
export const updateUserProfile = async (
  userId: string,
  updates: Partial<User>,
): Promise<{ success: boolean; error?: string }> => {
  try {
    await prisma.user.update({
      where: { id: userId },
      data: updates,
    })

    return { success: true }
  } catch (error: any) {
    console.error("Update profile error:", error)
    return { success: false, error: `Profile update failed: ${error.message || "Unknown error"}` }
  } finally {
    await prisma.$disconnect()
  }
}
