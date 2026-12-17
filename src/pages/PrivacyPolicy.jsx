import { Card, CardContent } from '@/components/ui/card';
import { Shield, Lock, Eye, UserCheck, Database, Globe } from 'lucide-react';
import { createPageUrl } from '@/utils';

export default function PrivacyPolicyPage() {
  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-600 via-blue-800 to-cyan-900">
      <div className="container mx-auto max-w-4xl px-6 py-12">
        {/* Title */}
        <div className="text-center mb-12">
          <div className="flex items-center justify-center mb-4">
            <Shield className="w-12 h-12 text-purple-600" />
          </div>
          <h1 className="text-4xl font-bold text-gray-900 mb-4">Privacy Policy</h1>
          <p className="text-gray-600">Last Updated: December 13, 2026</p>
        </div>

        <Card className="mb-8">
          <CardContent className="p-8 prose prose-gray max-w-none">
            <section className="mb-8">
              <h2 className="text-2xl font-bold text-gray-900 mb-4 flex items-center gap-2">
                <Eye className="w-6 h-6 text-purple-600" />
                Introduction
              </h2>
              <p className="text-gray-700 leading-relaxed">
                Isolex Corporation ("we," "us," or "our") operates openTILL Point of Sale ("openTILL," "Service"). 
                This Privacy Policy explains how we collect, use, disclose, and safeguard your information when you use our Service.
              </p>
              <p className="text-gray-700 leading-relaxed mt-4">
                We are committed to protecting your privacy and ensuring the security of your personal and business information. 
                Please read this policy carefully to understand our practices regarding your data.
                </p>
                <p className="text-gray-700 leading-relaxed mt-4">
                openTILL is available to customers worldwide. If you use openTILL outside the United States, your
                information may be processed and stored in the U.S. and other countries. By using the Service you consent
                to such transfers, and you remain responsible for complying with local data-protection laws (such as the
                GDPR) that apply to your business and your customers.
                </p>
                <p className="text-gray-700 leading-relaxed mt-4">
                openTILL is a beta product. Features may change and defects may occur; please report any issues through our
                <a href={createPageUrl('Support')} className="text-purple-600 hover:underline"> Support / Ticket Portal</a>.
                </p>
                </section>

            <section className="mb-8">
              <h2 className="text-2xl font-bold text-gray-900 mb-4 flex items-center gap-2">
                <Database className="w-6 h-6 text-purple-600" />
                Information We Collect
              </h2>
              
              <h3 className="text-xl font-semibold text-gray-900 mb-3 mt-6">Personal Information</h3>
              <p className="text-gray-700 leading-relaxed mb-3">
                When you register for openTILL, we collect:
              </p>
              <ul className="list-disc pl-6 space-y-2 text-gray-700">
                <li>Business name and contact information</li>
                <li>Owner name and email address</li>
                <li>Phone number and business address</li>
                <li>Tax identification number (EIN/TIN)</li>
                <li>Payment information for subscription billing</li>
              </ul>

              <h3 className="text-xl font-semibold text-gray-900 mb-3 mt-6">Optional signup location</h3>
              <p className="text-gray-700 leading-relaxed">
                You can share a country or city when you register or activate an invitation.
                If you select “Use my location,” your browser asks for permission when needed and
                matches a nearby city on your device. openTILL receives only the place identifiers for
                this feature. You can also select a place manually or skip this step.
                The selection may be included in your private wallet signup request and acceptance record.
                After verification, we associate the place with your account so authorized platform
                administrators can review coverage and correct approximate locations on a private map.
                The map can also use city or country details already on your profile.
                This feature does not track your movement or use your location for payment eligibility.
              </p>

              <h3 className="text-xl font-semibold text-gray-900 mb-3 mt-6">Transaction Data</h3>
              <p className="text-gray-700 leading-relaxed mb-3">
                To provide our POS services, we process:
              </p>
              <ul className="list-disc pl-6 space-y-2 text-gray-700">
                <li>Order details and transaction amounts</li>
                <li>Payment method information (last 4 digits of cards)</li>
                <li>Customer information (if provided by you)</li>
                <li>Product and inventory data</li>
                <li>Sales reports and analytics</li>
              </ul>

              <h3 className="text-xl font-semibold text-gray-900 mb-3 mt-6">Technical Information</h3>
              <ul className="list-disc pl-6 space-y-2 text-gray-700">
                <li>IP addresses and device information</li>
                <li>Browser type and version</li>
                <li>Usage data and analytics</li>
                <li>Log files and error reports</li>
                <li>Cookies and similar tracking technologies</li>
              </ul>

              <h3 className="text-xl font-semibold text-gray-900 mb-3 mt-6">Blockchain & Wallet Information</h3>
              <p className="text-gray-700 leading-relaxed mb-3">
                To provide crypto, $DUC vault, reward, payout, and NFT Chip features, we may collect and process:
              </p>
              <ul className="list-disc pl-6 space-y-2 text-gray-700">
                <li>Solana wallet addresses you connect or configure</li>
                <li>On-chain transaction signatures and token transfer records</li>
                <li>$DUC balances, rewards, payout history, and historical records from retired features</li>
                <li>SNS subdomain registration details</li>
                <li>Ownership-verified wallet addresses and payout review records</li>
              </ul>
              <p className="text-gray-700 leading-relaxed mt-3">
                On-chain data is public and controlled by the blockchain network, not by us. We cannot alter or delete
                transactions once confirmed on-chain.
              </p>
            </section>

            <section className="mb-8">
              <h2 className="text-2xl font-bold text-gray-900 mb-4">Android App Permissions and Local Storage</h2>
              <p className="text-gray-700 leading-relaxed mb-3">
                The openTILL Android app opens the live HTTPS platform. Account, merchant, order and wallet-address
                information used by the platform follows this policy. The app maintains its own local sign-in,
                preferences and encrypted SMPF wallet storage, separate from Chrome and the earlier CMD app.
              </p>
              <p className="text-gray-700 leading-relaxed mb-3">
                Camera access is optional and requested when you initiate a supported barcode or QR scanning workflow.
                You must approve the app's camera prompt and any Android permission prompt. The Android shell does not
                request microphone access. The system file picker gives the app access to files you select; uploads
                send selected content to the service used by that feature.
              </p>
              <p className="text-gray-700 leading-relaxed mb-3">
                SMPF backup export saves an encrypted file to the location you select. A selected cloud document provider
                may sync that file under its own policy. Keep its password separately. Automatic Android cloud and
                device backup is disabled for this app. Uninstalling or clearing its data can remove your local wallet
                access; restore using the wallet's original recovery phrase or encrypted backup. Account sign-in does
                not recover wallet keys. Never send recovery material to support.
              </p>
              <p className="text-gray-700 leading-relaxed">
                A provider checkout or setup page is also governed by that provider's privacy policy. Some links open
                in your system browser. A provider may maintain its own cookies and account session independently of
                openTILL. Review the destination and its policy before submitting information.
              </p>
            </section>

            <section className="mb-8">
              <h2 className="text-2xl font-bold text-gray-900 mb-4 flex items-center gap-2">
                <Lock className="w-6 h-6 text-purple-600" />
                How We Use Your Information
              </h2>
              <p className="text-gray-700 leading-relaxed mb-3">
                We use the collected information for:
              </p>
              <ul className="list-disc pl-6 space-y-2 text-gray-700">
                <li><strong>Service Provision:</strong> Processing transactions, managing orders, and providing POS functionality</li>
                <li><strong>Account Management:</strong> Creating and maintaining your merchant account</li>
                <li><strong>Payment Processing:</strong> Facilitating payments through various payment gateways</li>
                <li><strong>Customer Support:</strong> Responding to inquiries and providing technical assistance</li>
                <li><strong>Analytics:</strong> Improving our services and understanding usage patterns</li>
                <li><strong>Compliance:</strong> Meeting legal and regulatory requirements (PCI-DSS, tax laws, etc.)</li>
                <li><strong>Marketing:</strong> Sending promotional materials (with your consent)</li>
                <li><strong>Security:</strong> Detecting and preventing fraud, security breaches, and unauthorized access</li>
              </ul>
            </section>

            <section className="mb-8">
              <h2 className="text-2xl font-bold text-gray-900 mb-4 flex items-center gap-2">
                <Globe className="w-6 h-6 text-purple-600" />
                Information Sharing and Disclosure
              </h2>
              
              <h3 className="text-xl font-semibold text-gray-900 mb-3 mt-6">Third-Party Service Providers</h3>
              <p className="text-gray-700 leading-relaxed mb-3">
                We may share your information with:
              </p>
              <ul className="list-disc pl-6 space-y-2 text-gray-700">
                <li><strong>Payment Providers:</strong> Your merchant’s activated provider, such as North, Stripe (openTILL PAY) or PayPal, where available. When you choose wallet funding, Stripe receives your selected public Solana address and token to prepare a purchase. Jupiter receives the token pair and amount for a swap estimate. Opening Jupiter or using an optional MoonPay service is subject to that provider’s eligibility and privacy requirements.</li>
                <li><strong>Blockchain Networks:</strong> Solana network (for crypto payments)</li>
                <li><strong>Cloud Services:</strong> AWS, Google Cloud (for data hosting)</li>
                <li><strong>Analytics Providers:</strong> For service improvement and usage analysis</li>
                <li><strong>Customer Support Tools:</strong> For ticket management and support</li>
              </ul>

              <h3 className="text-xl font-semibold text-gray-900 mb-3 mt-6">Legal Requirements</h3>
              <p className="text-gray-700 leading-relaxed">
                We may disclose your information when required by law, such as:
              </p>
              <ul className="list-disc pl-6 space-y-2 text-gray-700">
                <li>Compliance with court orders or subpoenas</li>
                <li>Cooperation with law enforcement investigations</li>
                <li>Protection of our legal rights and safety</li>
                <li>Prevention of fraud or security threats</li>
              </ul>

              <h3 className="text-xl font-semibold text-gray-900 mb-3 mt-6">Business Transfers</h3>
              <p className="text-gray-700 leading-relaxed">
                In the event of a merger, acquisition, or sale of assets, your information may be transferred 
                to the acquiring entity, subject to the same privacy protections.
              </p>
            </section>

            <section className="mb-8">
              <h2 className="text-2xl font-bold text-gray-900 mb-4">Data Security</h2>
              <p className="text-gray-700 leading-relaxed mb-3">
                We implement industry-standard security measures to protect your information:
              </p>
              <ul className="list-disc pl-6 space-y-2 text-gray-700">
                <li><strong>Encryption:</strong> All data transmitted is encrypted using TLS/SSL protocols</li>
                <li><strong>Card payments:</strong> Enter payment card details only on supported terminals or in the payment processor’s secure checkout fields.</li>
                <li><strong>Access Controls:</strong> Role-based access with multi-factor authentication</li>
                <li><strong>Data Isolation:</strong> Merchant data is strictly segregated by merchant ID</li>
                <li><strong>Regular Audits:</strong> Security assessments and vulnerability testing</li>
                <li><strong>Secure Storage:</strong> Encrypted databases with regular backups</li>
              </ul>
              <p className="text-gray-700 leading-relaxed mt-4">
                However, no method of transmission over the Internet is 100% secure. While we strive to protect 
                your information, we cannot guarantee absolute security.
              </p>
            </section>

            <section className="mb-8">
              <h2 className="text-2xl font-bold text-gray-900 mb-4">Data Retention</h2>
              <p className="text-gray-700 leading-relaxed">
                We retain your information for as long as your account is active or as needed to provide services. 
                After account closure, we retain data for:
              </p>
              <ul className="list-disc pl-6 space-y-2 text-gray-700">
                <li><strong>Transaction Records:</strong> 7 years (tax and compliance requirements)</li>
                <li><strong>Account Information:</strong> 90 days after closure (recovery period)</li>
                <li><strong>Audit Logs:</strong> 5 years (security and compliance)</li>
                <li><strong>Analytics Data:</strong> Anonymized and aggregated indefinitely</li>
              </ul>
            </section>

            <section className="mb-8">
              <h2 className="text-2xl font-bold text-gray-900 mb-4 flex items-center gap-2">
                <UserCheck className="w-6 h-6 text-purple-600" />
                Your Rights
              </h2>
              <p className="text-gray-700 leading-relaxed mb-3">
                Depending on your location, you may have the following rights:
              </p>
              <ul className="list-disc pl-6 space-y-2 text-gray-700">
                <li><strong>Access:</strong> Request a copy of your personal data</li>
                <li><strong>Correction:</strong> Update or correct inaccurate information</li>
                <li><strong>Deletion:</strong> Request deletion of your data (subject to legal requirements)</li>
                <li><strong>Portability:</strong> Receive your data in a machine-readable format</li>
                <li><strong>Opt-Out:</strong> Unsubscribe from marketing communications</li>
                <li><strong>Restriction:</strong> Limit how we process your data</li>
              </ul>
              <p className="text-gray-700 leading-relaxed mt-4">
                To exercise these rights, contact us at <strong>privacy@openTILL.io</strong>
              </p>
            </section>

            <section className="mb-8">
              <h2 className="text-2xl font-bold text-gray-900 mb-4">Cookies and Tracking</h2>
              <p className="text-gray-700 leading-relaxed mb-3">
                We use cookies and similar technologies to:
              </p>
              <ul className="list-disc pl-6 space-y-2 text-gray-700">
                <li>Maintain your login session</li>
                <li>Remember your preferences</li>
                <li>Analyze service usage and performance</li>
                <li>Provide personalized content</li>
              </ul>
              <p className="text-gray-700 leading-relaxed mt-4">
                You can control cookies through your browser settings. Note that disabling cookies may affect 
                service functionality.
              </p>
            </section>

            <section className="mb-8">
              <h2 className="text-2xl font-bold text-gray-900 mb-4">Children's Privacy</h2>
              <p className="text-gray-700 leading-relaxed">
                openTILL is not intended for individuals under 18 years of age. We do not knowingly 
                collect personal information from children. If we become aware of such collection, we will 
                delete the information immediately.
              </p>
            </section>

            <section className="mb-8">
              <h2 className="text-2xl font-bold text-gray-900 mb-4">International Data Transfers</h2>
              <p className="text-gray-700 leading-relaxed">
                Your information may be transferred to and processed in countries other than your own. 
                We ensure appropriate safeguards are in place to protect your data in accordance with this 
                Privacy Policy and applicable laws.
              </p>
            </section>

            <section className="mb-8">
              <h2 className="text-2xl font-bold text-gray-900 mb-4">Changes to This Policy</h2>
              <p className="text-gray-700 leading-relaxed">
                We may update this Privacy Policy from time to time. We will notify you of significant changes 
                via email or through our Service. Your continued use of openTILL after changes constitutes 
                acceptance of the updated policy.
              </p>
            </section>

            <section className="mb-8">
              <h2 className="text-2xl font-bold text-gray-900 mb-4 flex items-center gap-2">
                <UserCheck className="w-6 h-6 text-purple-600" />
                Contact Us
              </h2>
              <p className="text-gray-700 leading-relaxed mb-4">
                If you have questions or concerns about this Privacy Policy or our data practices, please contact us:
              </p>
              <div className="bg-gray-50 p-6 rounded-lg border border-gray-200">
                <p className="font-semibold text-gray-900 mb-2">Isolex Corporation</p>
                <p className="text-gray-700">Email: <a href="mailto:privacy@openTILL.io" className="text-purple-600 hover:underline">privacy@openTILL.io</a></p>
                <p className="text-gray-700">Support: <a href="mailto:support@openTILL.io" className="text-purple-600 hover:underline">support@openTILL.io</a></p>
                <p className="text-gray-700">Report Issues: <a href={createPageUrl('Support')} className="text-purple-600 hover:underline">Support / Ticket Portal</a></p>
                <p className="text-gray-700 mt-2">Address: Toledo, OH 43606</p>
              </div>
            </section>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
